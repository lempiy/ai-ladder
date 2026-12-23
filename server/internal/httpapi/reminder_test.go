package httpapi_test

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

const scheduler = "scheduler@example.com"

// outside records requests that would leave for Google and the push services.
type outside struct {
	next http.RoundTripper

	mu     sync.Mutex
	got    []request
	status map[string]int // Answers by host, 200 or 201 if missing.
}

type request struct {
	method, url string
	header      http.Header
	body        []byte
}

func (o *outside) RoundTrip(r *http.Request) (*http.Response, error) {
	if !strings.HasSuffix(r.URL.Host, "googleapis.com") {
		return o.next.RoundTrip(r)
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	o.got = append(o.got, request{r.Method, r.URL.String(), r.Header, body})
	status := o.status[r.URL.Host]
	if status == 0 {
		status = http.StatusOK
		if r.URL.Host == "fcm.googleapis.com" {
			status = http.StatusCreated
		}
	}
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}")), Request: r}, nil
}

// take returns the requests since the last call.
func (o *outside) take() []request {
	o.mu.Lock()
	defer o.mu.Unlock()
	got := o.got
	o.got = nil
	return got
}

func (o *outside) answer(host string, status int) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.status[host] = status
}

// phone is a browser that agreed to notifications.
type phone struct {
	*device
	key    *ecdh.PrivateKey
	secret []byte
	body   string
}

func (d *device) subscribe(name string) *phone {
	d.env.t.Helper()
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		d.env.t.Fatal(err)
	}
	p := &phone{device: d, key: key, secret: []byte("sixteen bytes ok")}
	b64 := base64.RawURLEncoding.EncodeToString
	p.body = fmt.Sprintf(`{"endpoint":"https://fcm.googleapis.com/fcm/send/%s","expirationTime":null,"keys":{"p256dh":%q,"auth":%q}}`,
		name, b64(key.PublicKey().Bytes()), b64(p.secret))
	d.want(204, "POST", "/api/reminder/devices", p.body)
	return p
}

// read decrypts the message like the browser does (RFC 8291).
func (p *phone) read(r request) (m struct{ Title, Body, URL string }) {
	t := p.env.t
	t.Helper()
	must := func(b []byte, err error) []byte {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	salt, serverKey, text := r.body[:16], r.body[21:86], r.body[86:]
	public, err := ecdh.P256().NewPublicKey(serverKey)
	if err != nil {
		t.Fatal(err)
	}
	shared := must(p.key.ECDH(public))
	info := "WebPush: info\x00" + string(p.key.PublicKey().Bytes()) + string(serverKey)
	ikm := must(hkdf.Key(sha256.New, shared, p.secret, info, 32))
	key := must(hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16))
	nonce := must(hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12))
	block, err := aes.NewCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	plain := strings.TrimRight(string(must(gcm.Open(nil, nonce, text, nil))), "\x00")
	if err := json.Unmarshal([]byte(strings.TrimSuffix(plain, "\x02")), &m); err != nil {
		t.Fatal(err)
	}
	return m
}

// ring is Google calling at the set time.
func (e *env) ring(status int, body string, change ...func(claims map[string]any)) {
	e.t.Helper()
	claims := map[string]any{
		"iss": e.idp.Issuer, "aud": e.url, "sub": "9", "email": scheduler, "email_verified": true,
		"iat": time.Now().Unix(), "exp": time.Now().Add(time.Hour).Unix(),
	}
	for _, c := range change {
		c(claims)
	}
	token, err := e.idp.Sign(claims)
	if err != nil {
		e.t.Fatal(err)
	}
	e.device().want(status, "POST", "/api/reminder/run", body, "Authorization", "Bearer "+token)
}

func inKyiv(t *testing.T) time.Time {
	t.Helper()
	zone, err := time.LoadLocation("Europe/Kyiv")
	if err != nil {
		t.Fatal(err)
	}
	return time.Now().In(zone)
}

// today is an event of the learner's current day.
func today(t *testing.T, kind, payload string) string {
	t.Helper()
	utc := time.Now().UTC().Format(time.DateOnly)
	return strings.Replace(learned(kind, payload), `"localDay":"`+utc, `"localDay":"`+inKyiv(t).Format(time.DateOnly), 1)
}

func TestReminderComesUnlessTheSessionIsFinished(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.device()
	d.login()
	p := d.subscribe("a")

	e.ring(204, "")
	got := e.outside.take()
	if len(got) != 1 {
		t.Fatalf("%d messages", len(got))
	}
	if m := p.read(got[0]); m.Title != "Перший" || m.Body != "15 хв" || m.URL != "/#/lesson/l1" {
		t.Errorf("message %+v", m)
	}
	h := got[0].header
	if h.Get("Urgency") != "high" || h.Get("TTL") != "21600" || h.Get("Topic") != "reminder" || !strings.HasPrefix(h.Get("Authorization"), "vapid t=") {
		t.Errorf("headers %v", h)
	}

	// The lesson is read, a card is due, the test is still open.
	d.want(204, "POST", "/api/events", push(
		today(t, "lesson_completed", `{"lessonId":"l1"}`),
		today(t, "card_added", `{"cardId":"c1"}`),
		today(t, "card_reviewed", `{"cardId":"c1","rating":1,"state":{"due":"2020-01-01T00:00:00Z"}}`),
	))
	e.ring(204, "")
	if m := p.read(e.outside.take()[0]); m.Body != "лишився тест · серія 1 день · 1 картка чекає" || m.URL != "/#/quiz/l1" {
		t.Errorf("message %+v", m)
	}

	d.want(204, "POST", "/api/events", push(today(t, "quiz_completed", `{"lessonId":"l1","correct":5,"total":5}`)))
	e.ring(204, "")
	if got := e.outside.take(); len(got) != 0 {
		t.Errorf("a finished session still got %d reminders", len(got))
	}
	// The test button works even then.
	if got := d.want(200, "POST", "/api/reminder/test", ""); !strings.Contains(got, `"sent":1`) {
		t.Error(got)
	}
	if m := p.read(e.outside.take()[0]); m.Title != "Другий" {
		t.Errorf("message %+v", m)
	}
}

func TestReminderSettings(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.device()
	d.want(401, "GET", "/api/reminder", "")
	d.login()
	d.subscribe("a")
	if got := d.want(200, "GET", "/api/reminder", ""); !strings.Contains(got, `{"at":"09:00","days":[1,2,3,4,5,6,7],"pausedUntil":""}`) {
		t.Error(got)
	}

	schedule := func(settings, want string) {
		t.Helper()
		d.want(204, "PUT", "/api/reminder", settings)
		got := e.outside.take()
		if len(got) != 1 || got[0].method != "PATCH" || string(got[0].body) != `{"schedule":"`+want+`"}` ||
			got[0].url != "https://cloudscheduler.googleapis.com/v1/projects/p/locations/l/jobs/j?updateMask=schedule" {
			t.Errorf("schedule %+v", got)
		}
	}
	schedule(`{"at":"07:05","days":[7,1,2,1],"pausedUntil":""}`, "5 7 * * 1,2,0")
	if got := d.want(200, "GET", "/api/reminder", ""); !strings.Contains(got, `{"at":"07:05","days":[1,2,7],"pausedUntil":""}`) {
		t.Error(got)
	}

	now := inKyiv(t)
	weekday := (int(now.Weekday())+6)%7 + 1
	schedule(fmt.Sprintf(`{"at":"23:59","days":[%d]}`, weekday%7+1), fmt.Sprintf("59 23 * * %d", (weekday%7+1)%7))
	e.ring(204, "")
	every := `{"at":"08:00","days":[1,2,3,4,5,6,7],"pausedUntil":%q}`
	schedule(fmt.Sprintf(every, now.AddDate(0, 0, 1).Format(time.DateOnly)), "0 8 * * *")
	e.ring(204, "")
	if got := e.outside.take(); len(got) != 0 {
		t.Errorf("%d reminders on a day off or a pause", len(got))
	}
	schedule(fmt.Sprintf(every, now.Format(time.DateOnly)), "0 8 * * *")
	e.ring(204, "")
	if got := e.outside.take(); len(got) != 1 {
		t.Errorf("%d reminders on the day the pause ends", len(got))
	}

	// If the schedule cannot be moved, the old settings stay.
	e.outside.answer("cloudscheduler.googleapis.com", 403)
	d.want(500, "PUT", "/api/reminder", `{"at":"10:00","days":[1]}`)
	if got := d.want(200, "GET", "/api/reminder", ""); !strings.Contains(got, `"at":"08:00"`) {
		t.Error(got)
	}
	for _, bad := range []string{`{"at":"25:00","days":[1]}`, `{"at":"08:00","days":[]}`, `{"at":"08:00","days":[8]}`, `{"at":"08:00","days":[0]}`, `{"at":"08:00","days":[1],"pausedUntil":"soon"}`, `nope`} {
		d.want(400, "PUT", "/api/reminder", bad)
	}
}

func TestSnoozeRemindsOnlyThisUserInAnHour(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	first := e.device()
	first.login()
	mine := first.subscribe("mine")
	e.idp.SignInAs(second)
	other := e.device()
	other.login()
	other.subscribe("other")

	first.want(204, "POST", "/api/reminder/snooze", "")
	got := e.outside.take()
	var sent struct {
		Task struct {
			Name         string
			ScheduleTime time.Time
			HTTPRequest  struct {
				URL       string
				Body      []byte
				OIDCToken struct{ ServiceAccountEmail, Audience string }
			}
		}
	}
	if len(got) != 1 || got[0].url != "https://cloudtasks.googleapis.com/v2/projects/p/locations/l/queues/q/tasks" {
		t.Fatalf("task %+v", got)
	}
	if err := json.Unmarshal(got[0].body, &sent); err != nil {
		t.Fatal(err)
	}
	call := sent.Task.HTTPRequest
	if wait := time.Until(sent.Task.ScheduleTime); wait < 59*time.Minute || wait > time.Hour {
		t.Errorf("snoozed for %s", wait)
	}
	if call.URL != e.url+"/api/reminder/run" || call.OIDCToken.ServiceAccountEmail != scheduler || call.OIDCToken.Audience != e.url {
		t.Errorf("call %+v", call)
	}
	// The second phone taps the same button: the task is already there.
	e.outside.answer("cloudtasks.googleapis.com", 409)
	first.want(204, "POST", "/api/reminder/snooze", "")
	e.outside.answer("cloudtasks.googleapis.com", 503)
	first.want(500, "POST", "/api/reminder/snooze", "")
	e.outside.take()

	e.ring(204, string(call.Body))
	got = e.outside.take()
	if len(got) != 1 || !strings.HasSuffix(got[0].url, "/mine") {
		t.Fatalf("%d reminders, want one to the first user", len(got))
	}
	mine.read(got[0])
}

func TestOnlyTheSchedulerStartsReminders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.device()
	d.login()
	d.subscribe("a")
	d.want(401, "POST", "/api/reminder/run", "")
	d.want(401, "POST", "/api/reminder/run", "", "Authorization", "Bearer nope")
	for name, change := range map[string]func(map[string]any){
		"another account":    func(c map[string]any) { c["email"] = "learner@example.com" },
		"unverified account": func(c map[string]any) { c["email_verified"] = false },
		"another service":    func(c map[string]any) { c["aud"] = "https://example.com" },
		"sign-in token":      func(c map[string]any) { c["aud"] = "app" },
		"another issuer":     func(c map[string]any) { c["iss"] = "https://example.com" },
		"expired":            func(c map[string]any) { c["exp"] = time.Now().Add(-time.Hour).Unix() },
	} {
		t.Log(name)
		e.ring(401, "", change)
	}
	if got := e.outside.take(); len(got) != 0 {
		t.Errorf("%d reminders", len(got))
	}
}

func TestPushDevices(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.device()
	d.login()
	p := d.subscribe("a")
	for _, bad := range []string{
		"http://fcm.googleapis.com/x", "https://example.com/x", "https://fcm.googleapis.com.example.com/x",
		"https://fcm.googleapis.com:8080/x", "https://user@fcm.googleapis.com/x", "https://169.254.169.254/x", "https://notify.windows.com.evil.example/x",
	} {
		d.want(400, "POST", "/api/reminder/devices", strings.Replace(p.body, "https://fcm.googleapis.com/fcm/send/a", bad, 1))
	}
	d.want(400, "POST", "/api/reminder/devices", strings.Replace(p.body, `"auth":"`, `"auth":"xx`, 1))

	// A temporary problem is reported, so Google tries again. A browser that is gone is forgotten.
	e.outside.answer("fcm.googleapis.com", 503)
	e.ring(500, "")
	e.outside.answer("fcm.googleapis.com", 410)
	e.ring(204, "")
	e.outside.answer("fcm.googleapis.com", 0)
	e.outside.take()
	e.ring(204, "")
	if got := e.outside.take(); len(got) != 0 {
		t.Error("the browser that is gone got a reminder")
	}

	d.want(204, "POST", "/api/reminder/devices", p.body)
	d.want(204, "POST", "/api/reminder/devices", p.body)
	d.want(204, "DELETE", "/api/reminder/devices", p.body)
	if got := d.want(200, "POST", "/api/reminder/test", ""); !strings.Contains(got, `"sent":0`) {
		t.Error(got)
	}
}
