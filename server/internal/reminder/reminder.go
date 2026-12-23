// Package reminder sends a notification in the morning, unless today's session is finished.
package reminder

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	runPath     = "/api/reminder/run"
	snoozeFor   = time.Hour
	maxBody     = 8 << 10
	pushTimeout = 10 * time.Second
	// A phone that was off should not show the morning reminder in the evening.
	keepFor = 6 * time.Hour
)

// Config turns reminders on if it has a key.
type Config struct {
	// VAPIDKey is the private key that identifies this server to push services, base64url.
	VAPIDKey string
	// Google is nil in local development: reminders can be sent, but not at a set time.
	Google *Google
}

// Service has the HTTP handlers.
type Service struct {
	cfg       Config
	publicKey string
	publicURL string
	auth      *auth.Auth
	store     *store.Store
	content   *content.Loader
	zone      *time.Location
	push      *http.Client
	runs      metric.Int64Counter
}

// NewVAPIDKey returns a new private key for Config.
func NewVAPIDKey() (string, error) {
	private, _, err := webpush.GenerateVAPIDKeys()
	return private, err
}

// New checks the key. transport may be nil.
func New(a *auth.Auth, s *store.Store, c *content.Loader, publicURL string, cfg Config, transport http.RoundTripper) (*Service, error) {
	r := &Service{cfg: cfg, publicURL: publicURL, auth: a, store: s, content: c}
	if cfg.VAPIDKey != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cfg.VAPIDKey)
		if err != nil {
			return nil, errors.New("VAPID key is not base64url") // The error itself would show a part of the key.
		}
		key, err := ecdh.P256().NewPrivateKey(raw)
		if err != nil {
			return nil, fmt.Errorf("VAPID key: %w", err)
		}
		r.publicKey = base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes())
	}
	r.push = &http.Client{
		Transport: transport, Timeout: pushTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	var err error
	if r.zone, err = learning.Zone(); err != nil {
		return nil, err
	}
	r.runs, err = otel.Meter("ai-ladder").Int64Counter("ladder.reminders", metric.WithDescription("Reminders by result"))
	return r, err
}

// Register adds the routes. signedIn passes the user to handlers of the app.
func (s *Service) Register(mux *http.ServeMux, signedIn func(func(http.ResponseWriter, *http.Request, store.User)) http.HandlerFunc) {
	mux.HandleFunc("GET /api/reminder", signedIn(s.settings))
	mux.HandleFunc("PUT /api/reminder", signedIn(s.save))
	mux.HandleFunc("POST /api/reminder/devices", signedIn(s.addDevice))
	mux.HandleFunc("DELETE /api/reminder/devices", signedIn(s.removeDevice))
	mux.HandleFunc("POST /api/reminder/test", signedIn(s.test))
	mux.HandleFunc("POST /api/reminder/snooze", signedIn(s.snooze))
	mux.HandleFunc("POST "+runPath, s.run)
}

func (s *Service) settings(w http.ResponseWriter, r *http.Request, u store.User) {
	reminder, err := s.store.Reminder(r.Context(), u.ID)
	if err != nil {
		fail(w, r, err)
		return
	}
	// Without a key the app hides reminders.
	reply(w, map[string]any{"publicKey": s.publicKey, "reminder": reminder})
}

func (s *Service) save(w http.ResponseWriter, r *http.Request, u store.User) {
	var in store.Reminder
	if !decode(w, r, &in) {
		return
	}
	at, err := time.Parse("15:04", in.At)
	if err != nil {
		http.Error(w, "at must be HH:MM", http.StatusBadRequest)
		return
	}
	slices.Sort(in.Days)
	in.Days = slices.Compact(in.Days)
	if len(in.Days) == 0 || in.Days[0] < 1 || in.Days[len(in.Days)-1] > 7 {
		http.Error(w, "days must be numbers from 1 to 7", http.StatusBadRequest)
		return
	}
	if in.PausedUntil != "" {
		if _, err := time.Parse(time.DateOnly, in.PausedUntil); err != nil {
			http.Error(w, "pausedUntil is not a date", http.StatusBadRequest)
			return
		}
	}
	// The schedule goes first: settings that say one time and a job that runs at another would
	// look like a reminder that is lost.
	if s.cfg.Google != nil {
		if err := s.cfg.Google.daily(r.Context(), cron(at, in.Days)); err != nil {
			fail(w, r, fmt.Errorf("move the job: %w", err))
			return
		}
	}
	if err := s.store.SaveReminder(r.Context(), u.ID, in); err != nil {
		fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) addDevice(w http.ResponseWriter, r *http.Request, u store.User) {
	var d store.PushDevice
	if !decode(w, r, &d) {
		return
	}
	if !isPushService(d.Endpoint) {
		http.Error(w, "endpoint is not a known push service", http.StatusBadRequest)
		return
	}
	key, err1 := base64.RawURLEncoding.DecodeString(d.Keys.P256dh)
	secret, err2 := base64.RawURLEncoding.DecodeString(d.Keys.Auth)
	_, err3 := ecdh.P256().NewPublicKey(key)
	if errors.Join(err1, err2, err3) != nil || len(secret) != 16 {
		http.Error(w, "keys are not valid", http.StatusBadRequest)
		return
	}
	if err := s.store.AddPushDevice(r.Context(), u.ID, d); err != nil {
		fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) removeDevice(w http.ResponseWriter, r *http.Request, u store.User) {
	var d store.PushDevice
	if !decode(w, r, &d) {
		return
	}
	if err := s.store.RemovePushDevice(r.Context(), u.ID, d.Endpoint); err != nil {
		fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// test sends today's reminder now, even if the session is finished.
func (s *Service) test(w http.ResponseWriter, r *http.Request, u store.User) {
	state, bundle, now, err := s.load(r.Context(), u.ID)
	if err != nil {
		fail(w, r, err)
		return
	}
	m, ok := compose(state, bundle, now)
	if !ok {
		m = message{Title: "AI Ladder", Body: "Нагадування працюють. На сьогодні нічого не чекає.", URL: "/"}
	}
	sent, err := s.send(r.Context(), u.ID, m)
	if err != nil {
		fail(w, r, err)
		return
	}
	reply(w, map[string]int{"sent": sent})
}

type runBody struct {
	// User is set for a snoozed reminder. Without it everybody gets theirs.
	User string `json:"user"`
}

func (s *Service) snooze(w http.ResponseWriter, r *http.Request, u store.User) {
	if s.cfg.Google == nil {
		http.Error(w, "nothing here can wait for an hour", http.StatusNotImplemented)
		return
	}
	body, err := json.Marshal(runBody{User: u.ID})
	if err != nil {
		fail(w, r, err)
		return
	}
	now := time.Now()
	name := "snooze-" + u.ID + "-" + now.UTC().Format("2006010215")
	if err := s.cfg.Google.once(r.Context(), name, now.Add(snoozeFor), s.publicURL+runPath, s.publicURL, body); err != nil {
		fail(w, r, fmt.Errorf("snooze: %w", err))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// run is called by Google at the set time. An error makes it try again.
func (s *Service) run(w http.ResponseWriter, r *http.Request) {
	if s.cfg.Google == nil {
		http.NotFound(w, r)
		return
	}
	if err := s.auth.VerifyService(r, s.publicURL, s.cfg.Google.Caller); err != nil {
		slog.WarnContext(r.Context(), "reminder refused", "error", err)
		http.Error(w, "only the scheduler may call this", http.StatusUnauthorized)
		return
	}
	var in runBody
	if r.ContentLength != 0 && !decode(w, r, &in) {
		return
	}
	users, err := s.store.PushUsers(r.Context())
	if err != nil {
		fail(w, r, err)
		return
	}
	var problems []error
	for _, u := range users {
		if in.User != "" && in.User != u.ID || !s.auth.Allowed(u.Email) {
			continue
		}
		result, err := s.remind(r.Context(), u, in.User != "")
		if err != nil {
			problems = append(problems, err)
			result = "error"
		}
		slog.InfoContext(r.Context(), "reminder", "user", u.ID, "result", result, "snoozed", in.User != "")
		s.runs.Add(r.Context(), 1, metric.WithAttributes(attribute.String("result", result)))
	}
	if err := errors.Join(problems...); err != nil {
		fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) remind(ctx context.Context, u store.User, snoozed bool) (result string, err error) {
	state, bundle, now, err := s.load(ctx, u.ID)
	if err != nil {
		return "", err
	}
	if state.FinishedToday {
		return "session finished", nil
	}
	settings, err := s.store.Reminder(ctx, u.ID)
	if err != nil {
		return "", err
	}
	if now.Format(time.DateOnly) < settings.PausedUntil {
		return "paused", nil
	}
	// A snoozed reminder may cross midnight into a day off.
	if weekday := (int(now.Weekday())+6)%7 + 1; !snoozed && !slices.Contains(settings.Days, weekday) {
		return "day off", nil
	}
	m, ok := compose(state, bundle, now)
	if !ok {
		return "nothing to do", nil
	}
	if _, err := s.send(ctx, u.ID, m); err != nil {
		return "", err
	}
	return "sent", nil
}

func (s *Service) load(ctx context.Context, userID string) (*learning.State, *content.Bundle, time.Time, error) {
	now := time.Now().In(s.zone)
	bundle, err := s.content.Get(ctx)
	if err != nil {
		return nil, nil, now, err
	}
	events, err := s.store.Events(ctx, userID)
	if err != nil {
		return nil, nil, now, err
	}
	state, err := learning.Compute(events, now.Format(time.DateOnly))
	return state, bundle, now, err
}

// send returns how many browsers got the message. Browsers that are gone are forgotten.
func (s *Service) send(ctx context.Context, userID string, m message) (sent int, err error) {
	devices, err := s.store.PushDevices(ctx, userID)
	if err != nil {
		return 0, err
	}
	body, err := json.Marshal(m)
	if err != nil {
		return 0, err
	}
	var problems []error
	for _, d := range devices {
		status, err := s.sendTo(ctx, d, body)
		switch {
		case err != nil:
			problems = append(problems, err)
		case status == http.StatusNotFound || status == http.StatusGone:
			if err := s.store.RemovePushDevice(ctx, userID, d.Endpoint); err != nil {
				problems = append(problems, err)
			}
		case status >= 300:
			problems = append(problems, fmt.Errorf("push service: HTTP %d", status))
		default:
			sent++
		}
	}
	return sent, errors.Join(problems...)
}

func (s *Service) sendTo(ctx context.Context, d store.PushDevice, body []byte) (status int, err error) {
	res, err := webpush.SendNotificationWithContext(ctx, body,
		&webpush.Subscription{Endpoint: d.Endpoint, Keys: webpush.Keys{Auth: d.Keys.Auth, P256dh: d.Keys.P256dh}},
		&webpush.Options{
			HTTPClient: s.push,
			// The contact for the push service. The site's address, so nobody's email leaves the server.
			Subscriber:      s.publicURL,
			VAPIDPublicKey:  s.publicKey,
			VAPIDPrivateKey: s.cfg.VAPIDKey,
			TTL:             int(keepFor.Seconds()),
			// High wakes a sleeping phone; the topic keeps only the newest undelivered reminder.
			Urgency: webpush.UrgencyHigh,
			Topic:   "reminder",
		})
	if err != nil {
		// The address in the error is a secret of the browser.
		return 0, fmt.Errorf("push service: %w", withoutURL(err))
	}
	return res.StatusCode, res.Body.Close()
}
