// Package fakeidp is an OpenID Connect issuer for tests and local development.
// It signs in whoever it is told to, without asking anything.
package fakeidp

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

// Person is who the issuer signs in.
type Person struct {
	Subject, Email string
	Unverified     bool
}

// IDP must not be used outside tests and local development.
type IDP struct {
	Issuer string

	key    *rsa.PrivateKey
	mu     sync.Mutex
	person Person
	codes  map[string]grant
	// Tamper changes the claims before signing, for tests of invalid tokens.
	Tamper func(claims map[string]any)
}

type grant struct {
	person                     Person
	clientID, nonce, challenge string
}

// New returns an issuer that signs in p.
func New(issuer string, p Person) (*IDP, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, err
	}
	return &IDP{Issuer: issuer, key: key, person: p, codes: map[string]grant{}}, nil
}

// SignInAs changes who the next sign-in is for.
func (i *IDP) SignInAs(p Person) {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.person = p
}

// ServeHTTP implements discovery, keys, authorization and token exchange.
func (i *IDP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/.well-known/openid-configuration":
		reply(w, map[string]any{
			"issuer":                                i.Issuer,
			"authorization_endpoint":                i.Issuer + "/authorize",
			"token_endpoint":                        i.Issuer + "/token",
			"jwks_uri":                              i.Issuer + "/keys",
			"id_token_signing_alg_values_supported": []string{"RS256"},
		})
	case "/keys":
		reply(w, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: i.key.Public(), KeyID: "1", Algorithm: "RS256", Use: "sig"}}})
	case "/authorize":
		i.authorize(w, r)
	case "/token":
		i.token(w, r)
	case "/claude":
		// A client of the MCP server, for its consent page.
		reply(w, map[string]any{
			"client_id": i.Issuer + "/claude", "client_name": "Claude",
			"redirect_uris": []string{i.Issuer + "/claude/callback"},
		})
	case "/claude/callback":
		reply(w, map[string]any{"connected": r.URL.Query().Has("code")})
	default:
		http.NotFound(w, r)
	}
}

func (i *IDP) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	back, err := url.Parse(q.Get("redirect_uri"))
	if err != nil || q.Get("code_challenge_method") != "S256" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	code := rand.Text()
	i.mu.Lock()
	person := i.person
	// Browser tests run in parallel and need an account each.
	if c, err := r.Cookie("fakeidp_subject"); err == nil {
		person.Subject = c.Value
	}
	i.codes[code] = grant{person, q.Get("client_id"), q.Get("nonce"), q.Get("code_challenge")}
	i.mu.Unlock()
	back.RawQuery = url.Values{"code": {code}, "state": {q.Get("state")}}.Encode()
	http.Redirect(w, r, back.String(), http.StatusFound) //nolint:gosec // Any redirect is fine for a fake.
}

func (i *IDP) token(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<16)
	code := r.PostFormValue("code")
	i.mu.Lock()
	g, ok := i.codes[code]
	delete(i.codes, code)
	i.mu.Unlock()
	sum := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
	if !ok || base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
		http.Error(w, `{"error":"invalid_grant"}`, http.StatusBadRequest)
		return
	}
	claims := map[string]any{
		"iss": i.Issuer, "aud": g.clientID, "sub": g.person.Subject, "nonce": g.nonce,
		"email": g.person.Email, "email_verified": !g.person.Unverified,
		"iat": time.Now().Unix(), "exp": time.Now().Add(time.Hour).Unix(),
	}
	if i.Tamper != nil {
		i.Tamper(claims)
	}
	idToken, err := i.Sign(claims)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	reply(w, map[string]any{"access_token": "unused", "token_type": "Bearer", "id_token": idToken})
}

// Sign returns an ID token with the claims.
func (i *IDP) Sign(claims map[string]any) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: i.key, KeyID: "1"}}, nil)
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(claims).Serialize()
}

func reply(w http.ResponseWriter, body any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(body)
}
