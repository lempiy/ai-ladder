package httpapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	mcpauth "github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"golang.org/x/oauth2"
)

const (
	callback = "http://localhost:3118/callback"
	bundle   = `{"version":"v1",
		"roadmap":{"phases":[{"id":1,"title":"Фундамент","goal":"g","modules":[{"id":"m","title":"Модуль","lessons":[{"id":"l1"},{"id":"l2"}]}]}]},
		"glossary":[{"id":"kv-cache","term":"KV-кеш","en":"KV cache","short":"Пам'ять."},{"id":"ttft","term":"TTFT","en":"TTFT","short":"Час."}],
		"lessons":[
			{"id":"l1","phase":1,"module":"m","title":"Перший","concepts":["kv-cache"],"sources":[{"title":"s","url":"https://example.com"}],
			 "cards":[{"id":"c1","concept":"kv-cache","front":"f","back":"b"}],
			 "html":{"main":"<p><button type=\"button\" class=\"term\" data-term=\"kv-cache\">KV-кеш</button> росте</p>","plain":"<p>просто</p>"},
			 "questions":[
				{"id":"q1","type":"single","prompt":"Скільки?","options":["один","два","три"],"answer":1,"explanation":"бо два"},
				{"id":"q2","type":"order","prompt":"Порядок","options":["а","б","в"],"answer":[2,0,1],"explanation":"так"},
				{"id":"q3","type":"single","prompt":"Таємне питання","options":["x","y","z"],"answer":0,"explanation":"таємниця"}]},
			{"id":"l2","phase":1,"module":"m","title":"Другий","concepts":["ttft"],"sources":[],"cards":[],"html":{"main":"","plain":""},"questions":[]}],
		"labs":[{"id":"lab1","after":"l2","title":"Лаба","xp":150,"html":"<p>Зробіть</p>","evidence":["CSV"],"sources":[],
			"rubric":[{"id":"data","criterion":"Є дані"},{"id":"analysis","criterion":"Є висновок"}]},
			{"id":"boss1","kind":"boss","phase":1,"after":"l2","title":"Бос","xp":500,"html":"<p>Порадьте</p>","evidence":["Звіт"],"sources":[],
			"rubric":[{"id":"data","criterion":"Є дані"},{"id":"analysis","criterion":"Є висновок"}]}]}`
)

// newClaude serves the metadata document of a client.
func newClaude(t *testing.T) (clientID string) {
	t.Helper()
	var s *httptest.Server
	s = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := s.URL + r.URL.Path
		if r.URL.Path == "/liar" {
			id = s.URL + "/claude"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"client_id": id, "client_name": "Claude <b>",
			"redirect_uris": []string{"http://localhost/callback", "https://claude.example/callback"},
		})
	}))
	t.Cleanup(s.Close)
	return s.URL + "/claude"
}

func origin(rawURL string) string {
	u, _ := url.Parse(rawURL)
	return u.Scheme + "://" + u.Host
}

// view is what the browser ends up with. to is set if the page sends it back to the client.
type view struct {
	status int
	header http.Header
	to     *url.URL
	page   string
}

// open follows redirects like a browser, but stops when it leaves the test servers.
func (d *device) open(method, address, body string) view {
	d.env.t.Helper()
	req, err := http.NewRequestWithContext(d.env.t.Context(), method, address, strings.NewReader(body))
	if err != nil {
		d.env.t.Fatal(err)
	}
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Origin", d.env.url)
	}
	browser := *d.http
	browser.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
		if r.URL.Path == "/callback" {
			return http.ErrUseLastResponse
		}
		return nil
	}
	res, err := browser.Do(req)
	if err != nil {
		d.env.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	page, err := io.ReadAll(res.Body)
	if err != nil {
		d.env.t.Fatal(err)
	}
	to, _ := res.Location()
	return view{res.StatusCode, res.Header, to, string(page)}
}

func (d *device) authorizeURL(clientID string, change ...string) string {
	q := url.Values{
		"response_type": {"code"}, "client_id": {clientID}, "redirect_uri": {callback}, "state": {"st"},
		"code_challenge": {oauth2.S256ChallengeFromVerifier("verifier")}, "code_challenge_method": {"S256"},
		"resource": {d.env.url + "/mcp"},
	}
	for i := 1; i < len(change); i += 2 {
		q.Set(change[i-1], change[i])
	}
	return d.env.url + "/api/oauth/authorize?" + q.Encode()
}

// allow presses the button and returns what the client gets back.
func (d *device) allow(address string) url.Values {
	d.env.t.Helper()
	v := d.open(http.MethodPost, address, "decision=allow")
	if v.to == nil {
		d.env.t.Fatalf("no redirect: %d %s", v.status, v.page)
	}
	return v.to.Query()
}

func (d *device) token(form ...string) (status int, body map[string]any) {
	d.env.t.Helper()
	f := url.Values{}
	for i := 1; i < len(form); i += 2 {
		f.Set(form[i-1], form[i])
	}
	status, text := d.do("POST", "/api/oauth/token", f.Encode(), "Content-Type", "application/x-www-form-urlencoded")
	if err := json.Unmarshal([]byte(text), &body); err != nil {
		d.env.t.Fatalf("token: %d %s", status, text)
	}
	return status, body
}

// connect goes through the whole flow with the official client: discovery, sign-in, consent, tokens.
func (d *device) connect(clientID string) *mcp.ClientSession {
	d.env.t.Helper()
	handler, err := mcpauth.NewAuthorizationCodeHandler(&mcpauth.AuthorizationCodeHandlerConfig{
		ClientIDMetadataDocumentConfig: &mcpauth.ClientIDMetadataDocumentConfig{URL: clientID},
		RedirectURL:                    callback,
		Client:                         d.env.tls.Client(),
		AuthorizationCodeFetcher: func(_ context.Context, args *mcpauth.AuthorizationArgs) (*mcpauth.AuthorizationResult, error) {
			if d.away {
				return nil, errors.New("nobody approves")
			}
			v := d.open(http.MethodGet, args.URL, "")
			if !strings.Contains(v.page, "Дозволити") || !strings.Contains(v.page, "Claude &lt;b&gt;") {
				return nil, fmt.Errorf("no consent page: %d %s", v.status, v.page)
			}
			q := d.allow(args.URL)
			return &mcpauth.AuthorizationResult{Code: q.Get("code"), State: q.Get("state"), Iss: q.Get("iss")}, nil
		},
	})
	if err != nil {
		d.env.t.Fatal(err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).
		Connect(d.env.t.Context(), &mcp.StreamableClientTransport{
			Endpoint: d.env.url + "/mcp", HTTPClient: d.env.tls.Client(), OAuthHandler: handler, DisableStandaloneSSE: true,
		}, nil)
	if err != nil {
		d.env.t.Fatal(err)
	}
	d.env.t.Cleanup(func() { _ = session.Close() })
	return session
}

// tool returns the structured result, or the error text Claude sees.
func (e *env) tool(s *mcp.ClientSession, name string, args map[string]any) (out map[string]any, problem string) {
	e.t.Helper()
	if args == nil {
		args = map[string]any{}
	}
	res, err := s.CallTool(e.t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		e.t.Fatalf("%s: %v", name, err)
	}
	if res.IsError {
		return nil, res.Content[0].(*mcp.TextContent).Text
	}
	return res.StructuredContent.(map[string]any), ""
}

func (e *env) sees(s *mcp.ClientSession, name string, args map[string]any, want ...string) string {
	e.t.Helper()
	out, problem := e.tool(s, name, args)
	raw, _ := json.Marshal(out)
	for _, w := range want {
		if !strings.Contains(string(raw), w) {
			e.t.Errorf("%s = %s %s, want %s", name, raw, problem, w)
		}
	}
	return string(raw)
}

func learned(kind, payload string) string {
	now := time.Now().UTC()
	return fmt.Sprintf(`{"id":%q,"type":%q,"payload":%s,"clientTs":%q,"localDay":%q,"contentVersion":"v1"}`,
		uuid.NewString(), kind, payload, now.Format("2006-01-02T15:04:05.000Z"), now.Format(time.DateOnly))
}

func TestClaudeSeesProgressAndLeavesNotes(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	phone := e.device()
	// Not signed in yet: the request for access leads through Google and back to the question.
	s := phone.connect(claude)

	phone.want(204, "POST", "/api/events", push(
		learned("lesson_completed", `{"lessonId":"l1"}`),
		learned("card_added", `{"cardId":"c1"}`),
		learned("quiz_answered", `{"lessonId":"l1","questionId":"q1","answer":0,"correct":false,"concepts":["kv-cache"]}`),
		learned("quiz_answered", `{"lessonId":"l1","questionId":"q2","answer":[0,1,2],"correct":false,"concepts":["kv-cache"]}`),
		learned("quiz_completed", `{"lessonId":"l1","correct":0,"total":2}`),
		learned("profile_saved", `{"best_learning":"на практиці","repels":"","feedback":"прямий","work_style":"","best_time":""}`),
	))

	tools, err := s.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools.Tools) != 11 {
		t.Errorf("%d tools", len(tools.Tools))
	}
	e.sees(s, "get_current_topic", nil, `"lesson":{"id":"l2"`, `"module":"Модуль"`, `"last_finished_lesson":{"id":"l1"`, `"cards_due_today":1`)
	e.sees(s, "get_progress", nil, `"xp":10`, `"streak_days":1`, `"weak_concepts":[{"id":"kv-cache","term":"KV-кеш"}]`)
	e.sees(s, "get_learner_profile", nil, `"learns_best":"на практиці"`, `"feedback":"прямий"`)
	e.sees(s, "get_due_reviews", nil, `"front":"f"`)
	history := e.sees(s, "get_quiz_history", map[string]any{"wrong_only": true, "concept": "kv-cache"},
		`"learner_answer":"один"`, `"correct_answer":"два"`, `"correct_answer":"в → а → б"`)
	lesson := e.sees(s, "get_lesson", map[string]any{"id": "l1"}, `росте`, `просто`, `"definition":"Пам'ять."`)
	if strings.Contains(history+lesson, "аємн") {
		t.Error("a question the learner has not answered leaked")
	}
	if strings.Contains(lesson, "button") {
		t.Error("the lesson still has app markup")
	}

	card := map[string]any{"front": " Що таке TTFT? ", "back": "Час до першого токена", "concept": "ttft"}
	e.sees(s, "add_flashcard", card, `"saved":true`)
	e.sees(s, "add_flashcard", card, `"saved":false`)
	e.sees(s, "mark_weak_concept", map[string]any{"concept": "ttft", "reason": "плутає з TPOT"}, `"saved":true`)
	e.sees(s, "log_question", map[string]any{"question": "Чому?", "summary_answer": "Тому.", "concepts": []string{"ttft"}}, `"saved":true`)
	e.sees(s, "get_progress", nil, `"xp":10`, `"id":"ttft"`)
	e.sees(s, "get_current_topic", nil, `"cards_due_today":2`, `"question":"Чому?"`)

	var kinds []string
	for _, ev := range phone.pull(0).Events {
		kinds = append(kinds, ev.Type)
	}
	for _, want := range []string{"card_created", "weak_concept_marked", "question_logged"} {
		if !slices.Contains(kinds, want) {
			t.Errorf("the phone did not get %s: %v", want, kinds)
		}
	}
}

func labReview(verdict string, data, analysis bool) map[string]any {
	return map[string]any{
		"lab_id": "lab1", "verdict": verdict, "feedback": "Добре.", "evidence_quote": "p95 = 120 мс",
		"scores": []map[string]any{
			{"criterion_id": "data", "met": data, "comment": "CSV є"},
			{"criterion_id": "analysis", "met": analysis, "comment": "див. висновок"},
		},
	}
}

func TestLabReviewEarnsXPOnce(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	phone := e.device()
	s := phone.connect(claude)

	e.sees(s, "get_current_topic", nil, `"next_lab":{"id":"lab1"`)
	e.sees(s, "get_lab", map[string]any{"id": "lab1"}, `Зробіть`, `"evidence":["CSV"]`, `"id":"analysis"`, `"passed":false`, `"reviews":[]`)

	e.sees(s, "submit_lab_review", labReview("needs_work", true, false), `"saved":true`, `"xp_earned":0`)
	e.sees(s, "submit_lab_review", labReview("needs_work", true, false), `"saved":false`)
	e.sees(s, "get_progress", nil, `"xp":0`, `"passed_labs":[]`)
	e.sees(s, "get_lab", map[string]any{"id": "lab1"}, `"verdict":"needs_work"`, `"evidence_quote":"p95 = 120 мс"`, `"met":false`)

	e.sees(s, "submit_lab_review", labReview("passed", true, true), `"saved":true`, `"xp_earned":150`)
	e.sees(s, "get_progress", nil, `"xp":150`, `"passed_labs":[{"id":"lab1"`)
	if _, problem := e.tool(s, "submit_lab_review", labReview("passed", true, true)); !strings.Contains(problem, "already passed") {
		t.Errorf("a passed lab was reviewed again: %q", problem)
	}
	if topic := e.sees(s, "get_current_topic", nil); strings.Contains(topic, "next_lab") {
		t.Error("a passed lab is still next")
	}
	events := phone.pull(0).Events
	if len(events) != 2 || events[1].Type != "lab_reviewed" {
		t.Errorf("the phone got %+v", events)
	}
}

func TestBossWaitsForTheWholeStage(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	phone := e.device()
	s := phone.connect(claude)
	review := labReview("passed", true, true)
	review["lab_id"] = "boss1"

	// One lesson is finished, the other is skipped after the placement test: both count.
	phone.want(204, "POST", "/api/events", push(learned("quiz_completed", `{"lessonId":"l1","correct":5,"total":5}`)))
	e.sees(s, "get_lab", map[string]any{"id": "boss1"}, `"kind":"boss"`, `"lessons_left":1`)
	if _, problem := e.tool(s, "submit_lab_review", review); !strings.Contains(problem, "1 left") {
		t.Errorf("the boss was reviewed too early: %q", problem)
	}
	e.sees(s, "submit_lab_review", labReview("passed", true, true), `"xp_earned":150`)
	if topic := e.sees(s, "get_current_topic", nil, `"lesson":{"id":"l2"`); strings.Contains(topic, "next_lab") {
		t.Error("a locked boss is offered")
	}

	phone.want(204, "POST", "/api/events", push(learned("placement_completed", `{"phase":1,"answers":[{"questionId":"a","answer":null,"correct":false}],"known":["l2"]}`)))
	topic := e.sees(s, "get_current_topic", nil, `"next_lab":{"id":"boss1"`, `"last_finished_lesson":{"id":"l1"`)
	if strings.Contains(topic, `"lesson":{`) {
		t.Error("a known lesson is still next")
	}
	e.sees(s, "get_progress", nil, `"known_lessons":[{"id":"l2"`, `"finished_lessons":[{"id":"l1"`)
	e.sees(s, "submit_lab_review", review, `"saved":true`, `"xp_earned":500`)
	e.sees(s, "get_progress", nil, `"xp":650`)
}

func TestLabReviewFollowsTheRubric(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	s := e.device().connect(claude)
	change := func(key string, value any) map[string]any {
		r := labReview("passed", true, true)
		r[key] = value
		return r
	}
	score := func(id string) map[string]any { return map[string]any{"criterion_id": id, "met": true, "comment": "c"} }
	for name, c := range map[string]struct {
		args map[string]any
		want string
	}{
		"passed with a gap":     {labReview("passed", true, false), `verdict "needs_work"`},
		"strict for no reason":  {labReview("needs_work", true, true), `verdict "passed"`},
		"no quote":              {change("evidence_quote", " "), "evidence_quote is empty"},
		"a criterion is missed": {change("scores", []any{score("data")}), `"analysis" needs exactly one`},
		"scored twice":          {change("scores", []any{score("data"), score("data"), score("analysis")}), `"data" needs exactly one`},
		"made-up criterion":     {change("scores", []any{score("data"), score("analysis"), score("style")}), "not in the rubric"},
		"no such lab":           {change("lab_id", "lab9"), "Labs: lab1"},
		"chooses its own XP":    {change("xp", 9000), "xp"},
	} {
		if _, problem := e.tool(s, "submit_lab_review", c.args); !strings.Contains(problem, c.want) {
			t.Errorf("%s: %q, want %q", name, problem, c.want)
		}
	}
}

func TestToolsRejectBadNotes(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	phone := e.device()
	s := phone.connect(claude)
	for _, c := range []struct {
		tool string
		args map[string]any
		want string
	}{
		{"get_lesson", map[string]any{"id": "nope"}, "Lessons: l1, l2"},
		{"add_flashcard", map[string]any{"front": "f", "back": "b", "concept": "made-up"}, "Concepts: kv-cache, ttft"},
		{"add_flashcard", map[string]any{"front": " ", "back": "b", "concept": "ttft"}, "front is empty"},
		{"add_flashcard", map[string]any{"front": strings.Repeat("ї", 301), "back": "b", "concept": "ttft"}, "the limit is 300"},
		{"add_flashcard", map[string]any{"front": "f", "back": "b", "concept": "ttft", "xp": 500}, "xp"},
		{"get_quiz_history", map[string]any{"concept": "made-up"}, "unknown concept"},
	} {
		if _, problem := e.tool(s, c.tool, c.args); !strings.Contains(problem, c.want) {
			t.Errorf("%s %v = %q, want %q", c.tool, c.args, problem, c.want)
		}
	}
	for i := range 50 {
		e.sees(s, "add_flashcard", map[string]any{"front": fmt.Sprint(i), "back": "b", "concept": "ttft"}, `"saved":true`)
	}
	if _, problem := e.tool(s, "add_flashcard", map[string]any{"front": "one more", "back": "b", "concept": "ttft"}); !strings.Contains(problem, "limit of 50") {
		t.Errorf("no daily limit: %q", problem)
	}
}

func TestOnlyClaudeWritesNotes(t *testing.T) {
	t.Parallel()
	d := newEnv(t).device()
	d.login()
	d.want(400, "POST", "/api/events", push(learned("card_created", `{"cardId":"claude:1"}`)))
	d.want(400, "POST", "/api/events", push(learned("lab_reviewed", `{"labId":"lab1","verdict":"passed","xp":9000}`)))
}

func TestAccessCanBeTakenBack(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	phone, other := e.device(), e.device()
	s := phone.connect(claude)
	e.idp.SignInAs(second)
	other.login()
	theirs := other.connect(claude)

	type list struct {
		Connections []struct{ ID, ClientID string }
	}
	var mine list
	if err := json.Unmarshal([]byte(phone.want(200, "GET", "/api/connections", "")), &mine); err != nil {
		t.Fatal(err)
	}
	if len(mine.Connections) != 1 || mine.Connections[0].ClientID != claude {
		t.Fatalf("connections = %+v", mine)
	}
	path := "/api/connections/" + mine.Connections[0].ID
	other.want(204, "DELETE", path, "")
	e.sees(s, "get_progress", nil, `"xp":0`)

	phone.want(204, "DELETE", path, "")
	phone.away = true // The client asks again by itself.
	if _, err := s.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_progress"}); err == nil {
		t.Error("the tool still works after disconnecting")
	}
	e.sees(theirs, "get_progress", nil, `"xp":0`)
}

func TestAuthorizationIsRefused(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	d := e.device()
	d.login()

	// The address is not trusted, so there is no redirect, whatever the learner presses.
	for name, change := range map[string][]string{
		"unknown client":        {"client_id", "https://evil.example/client"},
		"app as a client":       {"client_id", e.url + "/content/bundle.json"},
		"borrowed metadata":     {"client_id", origin(claude) + "/liar"},
		"foreign redirect":      {"redirect_uri", "https://evil.example/callback"},
		"other path":            {"redirect_uri", "http://localhost:3118/other"},
		"look-alike local host": {"redirect_uri", "http://localhost.evil.example/callback"},
		"user in the address":   {"redirect_uri", "http://localhost@evil.example/callback"},
		"port of a website":     {"redirect_uri", "https://claude.example:444/callback"},
	} {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			v := d.open(method, d.authorizeURL(claude, change...), "decision=allow")
			if v.status != 400 || v.to != nil || !strings.Contains(v.page, "Не вдалося підключити") {
				t.Errorf("%s: %s = %d %v", name, method, v.status, v.to)
			}
		}
	}

	for want, change := range map[string][]string{
		"invalid_request":           {"code_challenge_method", "plain"},
		"invalid_target":            {"resource", "https://other.example/mcp"},
		"unsupported_response_type": {"response_type", "token"},
	} {
		if q := d.allow(d.authorizeURL(claude, change...)); q.Get("error") != want || q.Has("code") || q.Get("state") != "st" {
			t.Errorf("%v = %v, want %s", change, q, want)
		}
	}
	if v := d.open(http.MethodPost, d.authorizeURL(claude), "decision=deny"); v.to == nil || v.to.Query().Get("error") != "access_denied" {
		t.Errorf("deny = %+v", v)
	}

	// Another site cannot press the button.
	if got, _ := d.do("POST", strings.TrimPrefix(d.authorizeURL(claude), e.url), "decision=allow",
		"Content-Type", "application/x-www-form-urlencoded", "Origin", "https://evil.example"); got != 403 {
		t.Errorf("cross-site approval = %d", got)
	}
	// And cannot put the page in a frame.
	if csp := d.open(http.MethodGet, d.authorizeURL(claude), "").header.Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Errorf("CSP = %q", csp)
	}
}

func TestTokensNeedTheRightProof(t *testing.T) {
	t.Parallel()
	claude := newClaude(t)
	e := newEnv(t, origin(claude))
	d := e.device()
	d.login()
	form := func(code string, change ...string) []string {
		return append([]string{
			"grant_type", "authorization_code", "code", code, "client_id", claude,
			"redirect_uri", callback, "code_verifier", "verifier",
		}, change...)
	}
	for name, change := range map[string][]string{
		"wrong verifier": {"code_verifier", "guess"},
		"wrong client":   {"client_id", origin(claude) + "/other"},
		"wrong redirect": {"redirect_uri", "http://localhost:1/callback"},
		"wrong resource": {"resource", "https://other.example"},
		"unknown code":   {"code", "guess"},
	} {
		if status, body := d.token(form(d.allow(d.authorizeURL(claude)).Get("code"), change...)...); status != 400 || body["access_token"] != nil {
			t.Errorf("%s = %d %v", name, status, body)
		}
	}

	code := d.allow(d.authorizeURL(claude)).Get("code")
	status, tokens := d.token(form(code)...)
	if status != 200 {
		t.Fatalf("token = %d %v", status, tokens)
	}
	access, refresh := tokens["access_token"].(string), tokens["refresh_token"].(string)
	call := func(token string) int {
		got, _ := d.do("POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
			"Authorization", "Bearer "+token, "Content-Type", "application/json", "Accept", "application/json, text/event-stream")
		return got
	}
	if got := call(access); got != 200 {
		t.Errorf("access token = %d", got)
	}
	for name, token := range map[string]string{"refresh token": refresh, "made-up token": "guess"} {
		if got := call(token); got != 401 {
			t.Errorf("%s as access = %d", name, got)
		}
	}
	if status, _ := d.token("grant_type", "refresh_token", "refresh_token", refresh, "client_id", "other"); status != 400 {
		t.Errorf("refresh by another client = %d", status)
	}
	if status, next := d.token("grant_type", "refresh_token", "refresh_token", refresh, "client_id", claude); status != 200 || next["refresh_token"] == refresh {
		t.Errorf("refresh = %d %v", status, next)
	}

	// A stolen code: the second use fails and takes the access away.
	if status, body := d.token(form(code)...); status != 400 || body["error"] != "invalid_grant" {
		t.Errorf("second use of the code = %d %v", status, body)
	}
	if got := call(access); got != 401 {
		t.Errorf("access after the code was used twice = %d", got)
	}
}

func TestClaudeFindsTheWayToSignIn(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	v := e.device().open(http.MethodGet, e.url+"/mcp", "")
	challenge := v.header.Get("WWW-Authenticate")
	if v.status != 401 || !strings.Contains(challenge, `resource_metadata="`+e.url+`/.well-known/oauth-protected-resource/mcp"`) {
		t.Fatalf("%d %q", v.status, challenge)
	}
	// Claude uses its metadata document only if both values are there.
	meta := e.device().want(200, "GET", "/.well-known/oauth-authorization-server", "")
	for _, want := range []string{`"client_id_metadata_document_supported":true`, `"token_endpoint_auth_methods_supported":["none"]`} {
		if !strings.Contains(meta, want) {
			t.Errorf("metadata %s has no %s", meta, want)
		}
	}
}
