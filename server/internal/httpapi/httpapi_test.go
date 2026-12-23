package httpapi_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/fakeidp"
	"github.com/lempiy/ai-ladder/server/internal/httpapi"
	"github.com/lempiy/ai-ladder/server/internal/reminder"
	"github.com/lempiy/ai-ladder/server/internal/store/storetest"
)

var (
	learner  = fakeidp.Person{Subject: "1", Email: "Learner@example.com"}
	second   = fakeidp.Person{Subject: "2", Email: "second@example.com"}
	stranger = fakeidp.Person{Subject: "3", Email: "stranger@example.com"}
)

type env struct {
	t   *testing.T
	url string
	idp *fakeidp.IDP
	tls *httptest.Server
	// outside stands for Google and the push services.
	outside *outside
}

// newEnv starts the server. The origins are the MCP clients it trusts.
func newEnv(t *testing.T, clients ...string) *env {
	t.Helper()
	var idpHandler, apiHandler http.Handler
	idpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { idpHandler.ServeHTTP(w, r) }))
	t.Cleanup(idpServer.Close)
	// TLS, because browsers and Go's cookie jar send Secure cookies only over it.
	apiServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The published app is on the same origin.
		if r.URL.Path == "/content/bundle.json" {
			_, _ = io.WriteString(w, bundle)
			return
		}
		apiHandler.ServeHTTP(w, r)
	}))
	t.Cleanup(apiServer.Close)

	idp, err := fakeidp.New(idpServer.URL, learner)
	if err != nil {
		t.Fatal(err)
	}
	idpHandler = idp
	s := storetest.New(t)
	a := auth.New(auth.Config{
		Issuer: idp.Issuer, ClientID: "app", ClientSecret: "secret", PublicURL: apiServer.URL,
		AllowedEmails: []string{"learner@example.com", "second@example.com"},
	}, s)
	key, err := reminder.NewVAPIDKey()
	if err != nil {
		t.Fatal(err)
	}
	out := &outside{next: apiServer.Client().Transport, status: map[string]int{}}
	if apiHandler, err = httpapi.New(a, s, httpapi.Config{
		PublicURL: apiServer.URL, OAuthClients: clients, Transport: out,
		Reminder: reminder.Config{VAPIDKey: key, Google: &reminder.Google{
			Job: "projects/p/locations/l/jobs/j", Queue: "projects/p/locations/l/queues/q",
			Caller: scheduler, HTTP: &http.Client{Transport: out},
		}},
	}); err != nil {
		t.Fatal(err)
	}
	return &env{t, apiServer.URL, idp, apiServer, out}
}

// device is a browser with its own cookies.
type device struct {
	env  *env
	http *http.Client
	away bool // Nobody answers when a client asks for access.
}

func (e *env) device() *device {
	jar, _ := cookiejar.New(nil)
	return &device{env: e, http: &http.Client{Jar: jar, Transport: e.tls.Client().Transport}}
}

func (d *device) do(method, path, body string, header ...string) (int, string) {
	d.env.t.Helper()
	req, err := http.NewRequestWithContext(d.env.t.Context(), method, d.env.url+path, strings.NewReader(body))
	if err != nil {
		d.env.t.Fatal(err)
	}
	for i := 1; i < len(header); i += 2 {
		req.Header.Set(header[i-1], header[i])
	}
	res, err := d.http.Do(req)
	if err != nil {
		d.env.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	text, err := io.ReadAll(res.Body)
	if err != nil {
		d.env.t.Fatal(err)
	}
	return res.StatusCode, string(text)
}

// login follows the redirects and returns the result the app sees in its URL.
func (d *device) login() string {
	d.env.t.Helper()
	req, err := http.NewRequestWithContext(d.env.t.Context(), http.MethodGet, d.env.url+"/api/auth/login", nil)
	if err != nil {
		d.env.t.Fatal(err)
	}
	res, err := d.http.Do(req)
	if err != nil {
		d.env.t.Fatal(err)
	}
	_ = res.Body.Close()
	return strings.TrimPrefix(res.Request.URL.Fragment, "/profile/")
}

func (d *device) want(status int, method, path, body string, header ...string) string {
	d.env.t.Helper()
	got, text := d.do(method, path, body, header...)
	if got != status {
		d.env.t.Fatalf("%s %s = %d %s, want %d", method, path, got, text, status)
	}
	return text
}

type page struct {
	Events []struct {
		ID       string          `json:"id"`
		Type     string          `json:"type"`
		Payload  json.RawMessage `json:"payload"`
		LocalDay string          `json:"localDay"`
		ClientTS string          `json:"clientTs"`
	} `json:"events"`
	Cursor int64 `json:"cursor"`
	More   bool  `json:"more"`
}

func (d *device) pull(cursor int64) page {
	d.env.t.Helper()
	var p page
	if err := json.Unmarshal([]byte(d.want(200, "GET", fmt.Sprintf("/api/sync?cursor=%d", cursor), "")), &p); err != nil {
		d.env.t.Fatal(err)
	}
	return p
}

func event(id string) string {
	return fmt.Sprintf(`{"id":%q,"type":"lesson_completed","payload":{"lessonId":"l1"},
		"clientTs":"2026-12-23T22:30:00.120Z","localDay":"2026-12-24","contentVersion":"v1","synced":0}`, id)
}

func push(events ...string) string { return `{"events":[` + strings.Join(events, ",") + `]}` }

func TestSyncBetweenDevices(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	phone, laptop := e.device(), e.device()
	for _, d := range []*device{phone, laptop} {
		if got := d.login(); got != "signed-in" {
			t.Fatalf("login = %q", got)
		}
	}
	id := uuid.NewString()
	phone.want(204, "POST", "/api/events", push(event(id)))
	// The phone lost the answer and sends the event again, with a new one.
	phone.want(204, "POST", "/api/events", push(event(id), event(uuid.NewString())))

	got := laptop.pull(0)
	if len(got.Events) != 2 || got.More {
		t.Fatalf("laptop got %d events, more = %v", len(got.Events), got.More)
	}
	first := got.Events[0]
	if first.ID != id || first.LocalDay != "2026-12-24" || first.ClientTS != "2026-12-23T22:30:00.120Z" {
		t.Errorf("event changed on the way: %+v", first)
	}
	if again := laptop.pull(got.Cursor); len(again.Events) != 0 || again.Cursor != got.Cursor {
		t.Errorf("second pull = %+v, want nothing new", again)
	}
}

func TestPagesCoverEverythingOnce(t *testing.T) {
	t.Parallel()
	d := newEnv(t).device()
	d.login()
	const batches, size = 6, 100
	var wg sync.WaitGroup
	for range batches {
		wg.Go(func() {
			events := make([]string, size)
			for i := range events {
				events[i] = event(uuid.NewString())
			}
			if status, text := d.do("POST", "/api/events", push(events...)); status != 204 {
				t.Errorf("push = %d %s", status, text)
			}
		})
	}
	// A reader that follows the cursor while others write must not miss anything.
	seen := map[string]bool{}
	var cursor int64
	read := func() bool {
		p := d.pull(cursor)
		for _, e := range p.Events {
			if seen[e.ID] {
				t.Errorf("event %s came twice", e.ID)
			}
			seen[e.ID] = true
		}
		cursor = p.Cursor
		return p.More
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	for running := true; running; {
		select {
		case <-done:
			running = false
		default:
		}
		for read() {
			continue
		}
	}
	if len(seen) != batches*size {
		t.Errorf("read %d events, want %d", len(seen), batches*size)
	}
}

func TestUsersAreIsolated(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	first, other := e.device(), e.device()
	first.login()
	e.idp.SignInAs(second)
	other.login()

	id := uuid.NewString()
	first.want(204, "POST", "/api/events", push(event(id)))
	if got := other.pull(0); len(got.Events) != 0 {
		t.Fatalf("second user sees %d events of the first", len(got.Events))
	}
	// The same id from another user is another event, not a conflict.
	other.want(204, "POST", "/api/events", push(event(id)))
	if got := other.pull(0); len(got.Events) != 1 {
		t.Errorf("second user has %d events, want 1", len(got.Events))
	}
}

func TestLogin(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		person fakeidp.Person
		tamper func(map[string]any)
		want   string
	}{
		"allowed, other letter case": {learner, nil, "signed-in"},
		"not on the allowlist":       {stranger, nil, "denied"},
		"unverified email":           {fakeidp.Person{Subject: "1", Email: learner.Email, Unverified: true}, nil, "failed"},
		"token for another app":      {learner, func(c map[string]any) { c["aud"] = "other" }, "failed"},
		"token from another issuer":  {learner, func(c map[string]any) { c["iss"] = "https://evil.example" }, "failed"},
		"expired token":              {learner, func(c map[string]any) { c["exp"] = 1 }, "failed"},
		"replayed token":             {learner, func(c map[string]any) { c["nonce"] = "old" }, "failed"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			e := newEnv(t)
			e.idp.SignInAs(tt.person)
			e.idp.Tamper = tt.tamper
			d := e.device()
			if got := d.login(); got != tt.want {
				t.Errorf("login = %q, want %q", got, tt.want)
			}
			wantStatus := http.StatusUnauthorized
			if tt.want == "signed-in" {
				wantStatus = http.StatusOK
			}
			d.want(wantStatus, "GET", "/api/sync?cursor=0", "")
		})
	}
}

func TestCallbackNeedsTheBrowserThatStarted(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.device()
	d.http.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	d.want(302, "GET", "/api/auth/login", "")
	d.want(302, "GET", "/api/auth/callback?code=x&state=forged", "")
	d.want(401, "GET", "/api/sync?cursor=0", "")
	e.device().do("GET", "/api/auth/callback?code=x&state=y", "")
}

func TestLogoutEndsTheSessionOnThisDeviceOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	phone, laptop := e.device(), e.device()
	phone.login()
	laptop.login()
	if got := phone.want(200, "GET", "/api/me", ""); !strings.Contains(got, learner.Email) {
		t.Errorf("me = %s", got)
	}
	phone.want(204, "POST", "/api/auth/logout", "")
	if got := phone.want(200, "GET", "/api/me", ""); strings.TrimSpace(got) != `{"user":null}` {
		t.Errorf("me after logout = %s", got)
	}
	phone.want(401, "GET", "/api/sync?cursor=0", "")
	laptop.want(200, "GET", "/api/sync?cursor=0", "")
}

func TestRequests(t *testing.T) {
	t.Parallel()
	d := newEnv(t).device()
	d.want(200, "GET", "/api/health", "")
	d.want(401, "POST", "/api/events", push())
	d.login()

	ok := event(uuid.NewString())
	tests := map[string]struct {
		body   string
		header []string
		want   int
	}{
		"no events":           {push(), nil, 204},
		"same origin":         {push(ok), []string{"Sec-Fetch-Site", "same-origin"}, 204},
		"another site":        {push(ok), []string{"Sec-Fetch-Site", "cross-site", "Origin", "https://evil.example"}, 403},
		"broken JSON":         {`{"events":[`, nil, 400},
		"bad id":              {push(event("1")), nil, 400},
		"unknown type":        {push(strings.Replace(ok, "lesson_completed", "xp_granted", 1)), nil, 400},
		"payload is a string": {push(strings.Replace(ok, `{"lessonId":"l1"}`, `"x"`, 1)), nil, 400},
		"huge payload":        {push(strings.Replace(ok, `"l1"`, `"`+strings.Repeat("x", 9000)+`"`, 1)), nil, 400},
		"bad day":             {push(strings.Replace(ok, "2026-12-24", "2026-13-24", 1)), nil, 400},
		"no time":             {push(strings.Replace(ok, "clientTs", "ts", 1)), nil, 400},
		"too many":            {push(strings.Split(strings.TrimSuffix(strings.Repeat(ok+"\n", 201), "\n"), "\n")...), nil, 400},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if got, text := d.do("POST", "/api/events", tt.body, tt.header...); got != tt.want {
				t.Errorf("status = %d %s, want %d", got, text, tt.want)
			}
		})
	}
	d.want(400, "GET", "/api/sync?cursor=-1", "")
	d.want(400, "GET", "/api/sync", "")
	d.want(404, "GET", "/api/nope", "")
}
