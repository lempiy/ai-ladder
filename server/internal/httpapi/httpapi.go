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
	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/mcpserver"
	"github.com/lempiy/ai-ladder/server/internal/oauth"
	"github.com/lempiy/ai-ladder/server/internal/reminder"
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
	"lesson_completed":    true,
	"quiz_answered":       true,
	"quiz_completed":      true,
	"card_added":          true,
	"card_reviewed":       true,
	"card_removed":        true,
	"profile_saved":       true,
	"placement_completed": true,
}

type api struct {
	auth   *auth.Auth
	store  *store.Store
	events metric.Int64Counter
}

// Config is what the handlers need besides the database.
type Config struct {
	PublicURL string // The origin the browser sees.
	// OAuthClients lists the origins of clients that may connect to the MCP server.
	OAuthClients []string
	// Transport is for requests to those clients, to the app and to push services. Tests replace it.
	Transport http.RoundTripper
	Reminder  reminder.Config
}

// New returns the root handler.
func New(a *auth.Auth, s *store.Store, cfg Config) (http.Handler, error) {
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
	mux.HandleFunc("GET /api/connections", h.signedIn(h.connections))
	mux.HandleFunc("DELETE /api/connections/{id}", h.signedIn(h.disconnect))

	authorization := oauth.New(a, s, cfg.PublicURL, cfg.OAuthClients, cfg.Transport)
	authorization.Register(mux)
	lessons := content.NewLoader(cfg.PublicURL, cfg.Transport)
	reminders, err := reminder.New(a, s, lessons, cfg.PublicURL, cfg.Reminder, cfg.Transport)
	if err != nil {
		return nil, fmt.Errorf("reminders: %w", err)
	}
	reminders.Register(mux, h.signedIn)
	tools, err := mcpserver.New(s, lessons)
	if err != nil {
		return nil, fmt.Errorf("mcp: %w", err)
	}
	mux.Handle(oauth.MCPPath, authorization.Protect(tools))

	// The proxy changes Host, so the browser's origin has to be named.
	csrf := http.NewCrossOriginProtection()
	if err := csrf.AddTrustedOrigin(cfg.PublicURL); err != nil {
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

// connections lists the apps that can use the MCP server.
func (h *api) connections(w http.ResponseWriter, r *http.Request, u store.User) {
	list, err := h.store.Connections(r.Context(), u.ID)
	if err != nil {
		internalError(w, r, err)
		return
	}
	reply(w, map[string]any{"connections": list})
}

func (h *api) disconnect(w http.ResponseWriter, r *http.Request, u store.User) {
	id := r.PathValue("id")
	if _, err := uuid.Parse(id); err != nil {
		http.Error(w, "id is not a UUID", http.StatusBadRequest)
		return
	}
	if err := h.store.Disconnect(r.Context(), u.ID, id); err != nil {
		internalError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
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
