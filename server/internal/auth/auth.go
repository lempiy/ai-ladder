// Package auth signs people in with Google and keeps their session in a cookie.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	// The __Host- prefix makes the browser refuse the cookie from any other host or without HTTPS.
	sessionCookie = "__Host-session"
	loginCookie   = "__Host-login"

	sessionTTL = 90 * 24 * time.Hour
	loginTTL   = 10 * time.Minute
)

// Config comes from the environment.
type Config struct {
	Issuer        string
	ClientID      string
	ClientSecret  string
	PublicURL     string // Origin the browser sees, without a trailing slash.
	AllowedEmails []string
}

// Auth handles sign-in and checks sessions.
type Auth struct {
	cfg   Config
	store *store.Store

	mu       sync.Mutex
	provider *oidc.Provider
}

// New does not contact Google yet, so a cold start does not wait for it.
func New(cfg Config, s *store.Store) *Auth { return &Auth{cfg: cfg, store: s} }

func (a *Auth) client(ctx context.Context) (*oidc.Provider, *oauth2.Config, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.provider == nil {
		// The provider keeps the context for refreshing keys, so it must outlive this request.
		p, err := oidc.NewProvider(context.WithoutCancel(ctx), a.cfg.Issuer)
		if err != nil {
			return nil, nil, fmt.Errorf("discover issuer: %w", err)
		}
		a.provider = p
	}
	return a.provider, &oauth2.Config{
		ClientID:     a.cfg.ClientID,
		ClientSecret: a.cfg.ClientSecret,
		Endpoint:     a.provider.Endpoint(),
		RedirectURL:  a.cfg.PublicURL + "/api/auth/callback",
		Scopes:       []string{oidc.ScopeOpenID, "email"},
	}, nil
}

// Login sends the browser to Google, and then to the app.
func (a *Auth) Login(w http.ResponseWriter, r *http.Request) { a.LoginAndReturn(w, r, "") }

// LoginAndReturn sends the browser to Google, and after a successful sign-in to the path on this
// origin. The path must come from the server, never from a parameter.
func (a *Auth) LoginAndReturn(w http.ResponseWriter, r *http.Request, path string) {
	_, conf, err := a.client(r.Context())
	if err != nil {
		a.fail(w, r, "failed", err)
		return
	}
	state, nonce, verifier := rand.Text(), rand.Text(), oauth2.GenerateVerifier()
	setCookie(w, loginCookie, strings.Join([]string{state, nonce, verifier, base64.RawURLEncoding.EncodeToString([]byte(path))}, "."), loginTTL)
	http.Redirect(w, r, conf.AuthCodeURL(state,
		oidc.Nonce(nonce),
		oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("prompt", "select_account"),
	), http.StatusFound)
}

// Callback finishes the sign-in and returns to the app.
func (a *Auth) Callback(w http.ResponseWriter, r *http.Request) {
	sub, email, path, err := a.identify(r)
	clearCookie(w, loginCookie)
	if err != nil {
		a.fail(w, r, "failed", err)
		return
	}
	if !a.Allowed(email) {
		a.fail(w, r, "denied", errors.New("email is not on the allowlist"))
		return
	}
	token := rand.Text()
	if err := a.store.SignIn(r.Context(), sub, email, token, time.Now().Add(sessionTTL)); err != nil {
		a.fail(w, r, "failed", err)
		return
	}
	setCookie(w, sessionCookie, token, sessionTTL)
	if path != "" {
		http.Redirect(w, r, a.cfg.PublicURL+path, http.StatusFound) //nolint:gosec // The path is ours, from a __Host- cookie.
		return
	}
	a.toApp(w, r, "signed-in")
}

// identify checks everything Google sent back and returns who signed in and where to go next.
func (a *Auth) identify(r *http.Request) (sub, email, path string, err error) {
	cookie, err := r.Cookie(loginCookie)
	if err != nil {
		return "", "", "", errors.New("login cookie is missing")
	}
	parts := strings.Split(cookie.Value, ".")
	if len(parts) != 4 {
		return "", "", "", errors.New("login cookie is malformed")
	}
	state, nonce, verifier := parts[0], parts[1], parts[2]
	next, err := base64.RawURLEncoding.DecodeString(parts[3])
	if err != nil {
		return "", "", "", errors.New("login cookie is malformed")
	}
	q := r.URL.Query()
	if subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(state)) != 1 {
		return "", "", "", errors.New("state does not match")
	}
	if e := q.Get("error"); e != "" {
		return "", "", "", fmt.Errorf("issuer refused: %q", e)
	}
	provider, conf, err := a.client(r.Context())
	if err != nil {
		return "", "", "", err
	}
	token, err := conf.Exchange(r.Context(), q.Get("code"), oauth2.VerifierOption(verifier))
	if err != nil {
		return "", "", "", fmt.Errorf("exchange code: %w", err)
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok {
		return "", "", "", errors.New("no id_token")
	}
	id, err := provider.VerifierContext(r.Context(), &oidc.Config{ClientID: a.cfg.ClientID}).Verify(r.Context(), raw)
	if err != nil {
		return "", "", "", fmt.Errorf("verify id_token: %w", err)
	}
	if subtle.ConstantTimeCompare([]byte(id.Nonce), []byte(nonce)) != 1 {
		return "", "", "", errors.New("nonce does not match")
	}
	var claims struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	if err := id.Claims(&claims); err != nil {
		return "", "", "", fmt.Errorf("read claims: %w", err)
	}
	if !claims.Verified {
		return "", "", "", errors.New("email is not verified")
	}
	return id.Subject, claims.Email, string(next), nil
}

// Logout ends the session.
func (a *Auth) Logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		if err := a.store.SignOut(r.Context(), c.Value); err != nil {
			slog.ErrorContext(r.Context(), "sign out", "error", err)
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	}
	clearCookie(w, sessionCookie)
	w.WriteHeader(http.StatusNoContent)
}

// User returns store.ErrNoSession for people who are not signed in or no longer on the allowlist.
func (a *Auth) User(r *http.Request) (store.User, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return store.User{}, store.ErrNoSession
	}
	u, err := a.store.UserBySession(r.Context(), c.Value)
	if err == nil && !a.Allowed(u.Email) {
		return store.User{}, store.ErrNoSession
	}
	return u, err
}

// VerifyService checks that Google signed the request for this server on behalf of the service account.
func (a *Auth) VerifyService(r *http.Request, audience, account string) error {
	raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return errors.New("no token")
	}
	provider, _, err := a.client(r.Context())
	if err != nil {
		return err
	}
	id, err := provider.VerifierContext(r.Context(), &oidc.Config{ClientID: audience}).Verify(r.Context(), raw)
	if err != nil {
		return fmt.Errorf("verify token: %w", err)
	}
	var claims struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	if err := id.Claims(&claims); err != nil {
		return fmt.Errorf("read claims: %w", err)
	}
	if !claims.Verified || claims.Email != account {
		return errors.New("another account")
	}
	return nil
}

// Allowed tells whether the email is on the allowlist.
func (a *Auth) Allowed(email string) bool {
	return slices.ContainsFunc(a.cfg.AllowedEmails, func(e string) bool { return strings.EqualFold(e, email) })
}

func (a *Auth) fail(w http.ResponseWriter, r *http.Request, result string, err error) {
	slog.WarnContext(r.Context(), "sign-in "+result, "error", err)
	a.toApp(w, r, result)
}

func (a *Auth) toApp(w http.ResponseWriter, r *http.Request, result string) {
	http.Redirect(w, r, a.cfg.PublicURL+"/#/profile/"+result, http.StatusFound)
}

func setCookie(w http.ResponseWriter, name, value string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: int(ttl.Seconds()),
		HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
	})
}

func clearCookie(w http.ResponseWriter, name string) { setCookie(w, name, "", -time.Second) }
