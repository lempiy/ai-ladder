// Package oauth lets Claude ask the learner for access to the MCP server.
//
// It is a small OAuth 2.1 authorization server: public clients identified by a Client ID Metadata
// Document, the authorization code flow with PKCE, and rotating refresh tokens. There is one scope.
package oauth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	mcpauth "github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/oauthex"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	// Scope covers everything the MCP server offers.
	Scope = "learning"

	// MCPPath is where the protected MCP server lives.
	MCPPath = "/mcp"

	authorizePath = "/api/oauth/authorize"
	tokenPath     = "/api/oauth/token" //nolint:gosec // A path, not a secret.
	// The path is part of the name: RFC 9728 puts the resource's path after the well-known prefix.
	resourcePath = "/.well-known/oauth-protected-resource" + MCPPath

	codeTTL    = time.Minute
	accessTTL  = time.Hour
	refreshTTL = 90 * 24 * time.Hour
)

//go:embed consent.html
var consentHTML string

var consentPage = template.Must(template.New("consent").Parse(consentHTML))

// Server handles authorization. The learner is recognized by the app's own session.
type Server struct {
	auth    *auth.Auth
	store   *store.Store
	url     string // Public origin, also the issuer.
	clients *clients
}

// New trusts only clients whose metadata lives on one of the origins. transport may be nil.
func New(a *auth.Auth, s *store.Store, publicURL string, origins []string, transport http.RoundTripper) *Server {
	return &Server{a, s, publicURL, newClients(origins, transport)}
}

// Register adds the endpoints to the mux.
func (s *Server) Register(mux *http.ServeMux) {
	resource := mcpauth.ProtectedResourceMetadataHandler(&oauthex.ProtectedResourceMetadata{
		Resource:               s.url + MCPPath,
		ResourceName:           "AI Ladder",
		AuthorizationServers:   []string{s.url},
		ScopesSupported:        []string{Scope},
		BearerMethodsSupported: []string{"header"},
	})
	mux.Handle("GET "+resourcePath, resource)
	mux.Handle("GET /.well-known/oauth-protected-resource", resource)
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", s.metadata)
	mux.HandleFunc("GET "+authorizePath, s.authorize)
	mux.HandleFunc("POST "+authorizePath, s.authorize)
	mux.HandleFunc("POST "+tokenPath, s.token)
}

func (s *Server) metadata(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]any{
		"issuer":                                         s.url,
		"authorization_endpoint":                         s.url + authorizePath,
		"token_endpoint":                                 s.url + tokenPath,
		"scopes_supported":                               []string{Scope},
		"response_types_supported":                       []string{"code"},
		"grant_types_supported":                          []string{"authorization_code", "refresh_token"},
		"token_endpoint_auth_methods_supported":          []string{"none"},
		"code_challenge_methods_supported":               []string{"S256"},
		"client_id_metadata_document_supported":          true,
		"authorization_response_iss_parameter_supported": true,
	})
}

// Protect lets only requests with a valid access token through.
func (s *Server) Protect(next http.Handler) http.Handler {
	verify := func(ctx context.Context, token string, _ *http.Request) (*mcpauth.TokenInfo, error) {
		u, expires, err := s.store.UserByAccessToken(ctx, token)
		if errors.Is(err, store.ErrNoSession) || err == nil && !s.auth.Allowed(u.Email) {
			return nil, mcpauth.ErrInvalidToken
		}
		if err != nil {
			slog.ErrorContext(ctx, "check access token", "error", err)
			return nil, errors.New("internal error")
		}
		return &mcpauth.TokenInfo{UserID: u.ID, Scopes: []string{Scope}, Expiration: expires}, nil
	}
	return mcpauth.RequireBearerToken(verify, &mcpauth.RequireBearerTokenOptions{
		ResourceMetadataURL: s.url + resourcePath,
		Scopes:              []string{Scope},
	})(next)
}

// authorize shows what the client asks for, and on POST acts on the learner's decision. The request
// stays in the query both times, so it is checked again before a code is issued.
func (s *Server) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	c, err := s.clients.get(r.Context(), q.Get("client_id"))
	if err == nil && !c.allows(q.Get("redirect_uri")) {
		err = errors.New("redirect_uri is not registered")
	}
	redirect, parseErr := url.Parse(q.Get("redirect_uri"))
	if err = errors.Join(err, parseErr); err != nil {
		// Never redirect here: the address itself is not trusted.
		slog.WarnContext(r.Context(), "authorization refused", "error", err)
		s.page(w, http.StatusBadRequest, "", consent{})
		return
	}

	switch {
	case q.Get("response_type") != "code":
		s.back(w, r, redirect, url.Values{"error": {"unsupported_response_type"}})
		return
	case q.Get("code_challenge") == "" || q.Get("code_challenge_method") != "S256":
		s.back(w, r, redirect, url.Values{"error": {"invalid_request"}, "error_description": {"PKCE with S256 is required"}})
		return
	case !s.isResource(q):
		s.back(w, r, redirect, url.Values{"error": {"invalid_target"}})
		return
	}

	user, err := s.auth.User(r)
	if errors.Is(err, store.ErrNoSession) {
		s.auth.LoginAndReturn(w, r, r.URL.RequestURI())
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	if r.Method == http.MethodGet {
		id, _ := url.Parse(c.ID)
		s.page(w, http.StatusOK, redirect.Scheme+"://"+redirect.Host, consent{
			Client: c.Name, Host: id.Host, Redirect: redirect.Host, Local: local(redirect),
			Email: user.Email, Action: r.URL.RequestURI(),
		})
		return
	}
	if r.PostFormValue("decision") != "allow" {
		s.back(w, r, redirect, url.Values{"error": {"access_denied"}})
		return
	}
	code := rand.Text()
	grant := store.Grant{ClientID: c.ID, RedirectURI: q.Get("redirect_uri"), Challenge: q.Get("code_challenge")}
	if err := s.store.CreateGrant(r.Context(), user.ID, grant, code, time.Now().Add(codeTTL)); err != nil {
		internalError(w, r, err)
		return
	}
	slog.InfoContext(r.Context(), "access granted", "client", c.ID)
	s.back(w, r, redirect, url.Values{"code": {code}})
}

// isResource accepts a missing resource, because there is only one.
func (s *Server) isResource(v url.Values) bool {
	return !v.Has("resource") || v.Get("resource") == s.url+MCPPath
}

func (s *Server) back(w http.ResponseWriter, r *http.Request, to *url.URL, answer url.Values) {
	q := to.Query()
	for k, v := range answer {
		q[k] = v
	}
	if state := r.URL.Query().Get("state"); state != "" {
		q.Set("state", state)
	}
	q.Set("iss", s.url)
	target := *to
	target.RawQuery = q.Encode()
	// 303 turns the POST of the form into a GET.
	http.Redirect(w, r, target.String(), http.StatusSeeOther) //nolint:gosec // authorize has checked the address.
}

type consent struct {
	Client, Host, Redirect, Email, Action string
	Local                                 bool
}

func (s *Server) page(w http.ResponseWriter, status int, formTarget string, data consent) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	// Chrome applies form-action to the redirect after the form too, so the client has to be named.
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' "+formTarget)
	h.Set("Referrer-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	if err := consentPage.Execute(w, data); err != nil {
		slog.Warn("write consent page", "error", err)
	}
}

func (s *Server) token(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := r.ParseForm(); err != nil {
		tokenError(w, "invalid_request")
		return
	}
	f := r.PostForm
	if !s.isResource(f) {
		tokenError(w, "invalid_target")
		return
	}
	var kind store.Kind
	var secret string
	var check func(store.Grant) bool
	switch f.Get("grant_type") {
	case "authorization_code":
		kind, secret = store.Code, f.Get("code")
		sum := sha256.Sum256([]byte(f.Get("code_verifier")))
		challenge := base64.RawURLEncoding.EncodeToString(sum[:])
		check = func(g store.Grant) bool {
			return g.ClientID == f.Get("client_id") && g.RedirectURI == f.Get("redirect_uri") &&
				subtle.ConstantTimeCompare([]byte(g.Challenge), []byte(challenge)) == 1
		}
	case "refresh_token":
		kind, secret = store.Refresh, f.Get("refresh_token")
		check = func(g store.Grant) bool { return g.ClientID == f.Get("client_id") }
	default:
		tokenError(w, "unsupported_grant_type")
		return
	}
	now := time.Now()
	next := store.Tokens{
		Access: rand.Text(), AccessExpires: now.Add(accessTTL),
		Refresh: rand.Text(), RefreshExpires: now.Add(refreshTTL),
	}
	err := s.store.Exchange(r.Context(), kind, secret, check, next)
	if errors.Is(err, store.ErrInvalidGrant) {
		slog.WarnContext(r.Context(), "token refused", "error", err)
		tokenError(w, "invalid_grant")
		return
	}
	if err != nil {
		internalError(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]any{
		"access_token":  next.Access,
		"token_type":    "Bearer",
		"expires_in":    int(accessTTL.Seconds()),
		"refresh_token": next.Refresh,
		"scope":         Scope,
	})
}

func tokenError(w http.ResponseWriter, code string) {
	reply(w, http.StatusBadRequest, map[string]string{"error": code})
}

func reply(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		slog.Warn("write response", "error", err)
	}
}

func internalError(w http.ResponseWriter, r *http.Request, err error) {
	slog.ErrorContext(r.Context(), "request failed", "path", r.URL.Path, "error", fmt.Errorf("oauth: %w", err))
	http.Error(w, "internal error", http.StatusInternalServerError)
}
