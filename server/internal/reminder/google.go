package reminder

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Google runs reminders at the right time: Cloud Scheduler every day, Cloud Tasks once.
// Both call the server with an ID token of Caller.
type Google struct {
	Job    string // projects/…/locations/…/jobs/…
	Queue  string // projects/…/locations/…/queues/…
	Caller string // Email of the service account that may start reminders.
	HTTP   *http.Client
}

// daily moves the job. The job itself is created when the server is deployed, so there is one time
// for all users, which is enough while the course has one learner.
func (g *Google) daily(ctx context.Context, cron string) error {
	return g.call(ctx, http.MethodPatch, "https://cloudscheduler.googleapis.com/v1/"+g.Job+"?updateMask=schedule",
		map[string]any{"schedule": cron})
}

// once calls address at the time. The same name is accepted once, so two phones do not snooze twice.
func (g *Google) once(ctx context.Context, name string, at time.Time, address, audience string, body []byte) error {
	return g.call(ctx, http.MethodPost, "https://cloudtasks.googleapis.com/v2/"+g.Queue+"/tasks",
		map[string]any{"task": map[string]any{
			"name":         g.Queue + "/tasks/" + name,
			"scheduleTime": at.UTC().Format(time.RFC3339),
			"httpRequest": map[string]any{
				"url": address, "httpMethod": "POST", "body": base64.StdEncoding.EncodeToString(body),
				"headers":   map[string]string{"Content-Type": "application/json"},
				"oidcToken": map[string]string{"serviceAccountEmail": g.Caller, "audience": audience},
			},
		}})
}

func (g *Google) call(ctx context.Context, method, address string, body any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, address, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := g.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	alreadyExists := method == http.MethodPost && res.StatusCode == http.StatusConflict
	if res.StatusCode == http.StatusOK || alreadyExists {
		return nil
	}
	text, _ := io.ReadAll(io.LimitReader(res.Body, 1000))
	return fmt.Errorf("%s: HTTP %d: %s", req.URL.Host, res.StatusCode, text)
}

// cron turns the settings into a schedule. Cron counts Sunday as 0.
func cron(at time.Time, days []int) string {
	list := make([]string, len(days))
	for i, d := range days {
		list[i] = fmt.Sprint(d % 7)
	}
	week := strings.Join(list, ",")
	if len(days) == 7 {
		week = "*"
	}
	return fmt.Sprintf("%d %d * * %s", at.Minute(), at.Hour(), week)
}

// pushHosts are the push services of Chrome, Firefox, Safari and Edge. The server calls the address
// a browser gives it, so it must not be any address.
var pushHosts = []string{
	"fcm.googleapis.com", "jmt17.google.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com",
}

func isPushService(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	for _, h := range pushHosts {
		if u.Host == h || h[0] == '.' && strings.HasSuffix(u.Host, h) {
			return true
		}
	}
	return false
}
