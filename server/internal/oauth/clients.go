package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"sync"
	"time"
)

const (
	clientTTL     = time.Hour
	clientTimeout = 5 * time.Second
	maxClientDoc  = 64 << 10
)

// client is a Client ID Metadata Document: the client_id is the URL it is served at.
type client struct {
	ID           string   `json:"client_id"`
	Name         string   `json:"client_name"`
	RedirectURIs []string `json:"redirect_uris"`
}

type clients struct {
	origins []string
	http    *http.Client

	mu    sync.Mutex
	known map[string]cachedClient
}

type cachedClient struct {
	client
	until time.Time
}

func newClients(origins []string, transport http.RoundTripper) *clients {
	return &clients{
		origins: origins,
		http: &http.Client{
			Transport: transport,
			Timeout:   clientTimeout,
			// A redirect could lead away from the trusted origin.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		known: map[string]cachedClient{},
	}
}

// get downloads the document only from trusted origins, so nobody can make the server call other hosts.
func (c *clients) get(ctx context.Context, id string) (client, error) {
	u, err := url.Parse(id)
	if err != nil || u.User != nil || u.Fragment != "" || !slices.Contains(c.origins, u.Scheme+"://"+u.Host) {
		return client{}, errors.New("client is not trusted")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if known, ok := c.known[id]; ok && time.Now().Before(known.until) {
		return known.client, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, id, nil) //nolint:gosec // The origin is checked above.
	if err != nil {
		return client{}, err
	}
	res, err := c.http.Do(req) //nolint:gosec // The origin is checked above.
	if err != nil {
		return client{}, fmt.Errorf("client metadata: %w", err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return client{}, fmt.Errorf("client metadata: HTTP %d", res.StatusCode)
	}
	var doc client
	if err := json.NewDecoder(io.LimitReader(res.Body, maxClientDoc)).Decode(&doc); err != nil {
		return client{}, fmt.Errorf("client metadata: %w", err)
	}
	if doc.ID != id {
		return client{}, errors.New("client metadata belongs to another client")
	}
	c.known[id] = cachedClient{doc, time.Now().Add(clientTTL)}
	return doc, nil
}

// allows compares exactly, except for the port of a local app, which it picks at start (RFC 8252, 7.3).
func (c client) allows(redirect string) bool {
	if slices.Contains(c.RedirectURIs, redirect) {
		return true
	}
	u, err := url.Parse(redirect)
	if err != nil || !local(u) || u.User != nil {
		return false
	}
	u.Host = u.Hostname()
	if u.Host == "::1" {
		u.Host = "[::1]"
	}
	return slices.Contains(c.RedirectURIs, u.String())
}

func local(u *url.URL) bool {
	return u.Scheme == "http" && slices.Contains([]string{"localhost", "127.0.0.1", "::1"}, u.Hostname())
}
