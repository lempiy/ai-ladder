// Package httpapi holds the HTTP handlers of the server.
package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/metric"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	maxBody    = 1 << 20
	maxEvents  = 200
	maxPayload = 8 << 10
	pageSize   = 500
)

// eventTypes mirrors EventBody in app/src/core/events.ts. Deploy the server before the app
// when adding one: the app keeps sending an event until the server accepts it.
var eventTypes = map[string]bool{
	"lesson_completed": true,
	"quiz_answered":    true,
	"quiz_completed":   true,
	"card_added":       true,
	"card_reviewed":    true,
	"profile_saved":    true,
}

type api struct {
	auth   *auth.Auth
	store  *store.Store
	events metric.Int64Counter
}

// New returns the root handler. publicURL is the origin the browser sees.
func New(a *auth.Auth, s *store.Store, publicURL string) (http.Handler, error) {
	counter, err := otel.Meter("ai-ladder").Int64Counter("ladder.events.added",
		metric.WithDescription("New learning events, without repeated deliveries"))
	if err != nil {
		return nil, err
	}
	h := &api{a, s, counter}

	mux := http.NewServeMux()
	// Not /healthz: Cloud Run reserves paths that end with "z".
	mux.HandleFunc("GET /api/health", health)
	mux.HandleFunc("GET /api/auth/login", a.Login)
	mux.HandleFunc("GET /api/auth/callback", a.Callback)
	mux.HandleFunc("POST /api/auth/logout", a.Logout)
	mux.HandleFunc("GET /api/me", h.me)
	mux.HandleFunc("POST /api/events", h.signedIn(h.addEvents))
	mux.HandleFunc("GET /api/sync", h.signedIn(h.sync))

	// The proxy changes Host, so the browser's origin has to be named.
	csrf := http.NewCrossOriginProtection()
	if err := csrf.AddTrustedOrigin(publicURL); err != nil {
		return nil, fmt.Errorf("PUBLIC_URL: %w", err)
	}
	return noStore(csrf.Handler(mux)), nil
}

func health(w http.ResponseWriter, _ *http.Request) {
	reply(w, map[string]string{"status": "ok"})
}

// me answers 200 for anonymous visitors too: not being signed in is a normal state of the app.
func (h *api) me(w http.ResponseWriter, r *http.Request) {
	u, err := h.auth.User(r)
	switch {
	case errors.Is(err, store.ErrNoSession):
		reply(w, map[string]any{"user": nil})
	case err != nil:
		internalError(w, r, err)
	default:
		reply(w, map[string]any{"user": u})
	}
}

func (h *api) signedIn(next func(http.ResponseWriter, *http.Request, store.User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := h.auth.User(r)
		switch {
		case errors.Is(err, store.ErrNoSession):
			http.Error(w, "sign in first", http.StatusUnauthorized)
		case err != nil:
			internalError(w, r, err)
		default:
			next(w, r, u)
		}
	}
}

func (h *api) addEvents(w http.ResponseWriter, r *http.Request, u store.User) {
	var body struct {
		Events []store.Event `json:"events"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := dec.Decode(&body); err != nil {
		http.Error(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	if len(body.Events) > maxEvents {
		http.Error(w, fmt.Sprintf("at most %d events", maxEvents), http.StatusBadRequest)
		return
	}
	for i, e := range body.Events {
		if err := validate(e); err != nil {
			http.Error(w, fmt.Sprintf("event %d: %v", i, err), http.StatusBadRequest)
			return
		}
	}
	added, err := h.store.AddEvents(r.Context(), u.ID, body.Events)
	if err != nil {
		internalError(w, r, err)
		return
	}
	h.events.Add(r.Context(), added)
	w.WriteHeader(http.StatusNoContent)
}

func validate(e store.Event) error {
	if _, err := uuid.Parse(e.ID); err != nil {
		return errors.New("id is not a UUID")
	}
	if !eventTypes[e.Type] {
		return fmt.Errorf("unknown type %q", e.Type)
	}
	if len(e.Payload) == 0 || e.Payload[0] != '{' || len(e.Payload) > maxPayload {
		return fmt.Errorf("payload must be an object up to %d bytes", maxPayload)
	}
	if _, err := time.Parse(time.RFC3339, e.ClientTS); err != nil {
		return errors.New("clientTs is not a timestamp")
	}
	if _, err := time.Parse(time.DateOnly, e.LocalDay); err != nil {
		return errors.New("localDay is not a date")
	}
	return nil
}

func (h *api) sync(w http.ResponseWriter, r *http.Request, u store.User) {
	cursor, err := strconv.ParseInt(r.URL.Query().Get("cursor"), 10, 64)
	if err != nil || cursor < 0 {
		http.Error(w, "cursor must be a non-negative number", http.StatusBadRequest)
		return
	}
	events, next, err := h.store.EventsAfter(r.Context(), u.ID, cursor, pageSize)
	if err != nil {
		internalError(w, r, err)
		return
	}
	reply(w, map[string]any{"events": events, "cursor": next, "more": len(events) == pageSize})
}

func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, body any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(body); err != nil && !errors.Is(err, io.ErrClosedPipe) {
		slog.Warn("write response", "error", err)
	}
}

func internalError(w http.ResponseWriter, r *http.Request, err error) {
	slog.ErrorContext(r.Context(), "request failed", "path", r.URL.Path, "error", err)
	http.Error(w, "internal error", http.StatusInternalServerError)
}
