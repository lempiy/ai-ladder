// Package content reads the lessons the app has published.
package content

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	refreshAfter = 5 * time.Minute
	timeout      = 8 * time.Second
)

// Bundle mirrors the parts of Bundle in tools/src/bundle.ts that the server needs.
type Bundle struct {
	Version string `json:"version"`
	Roadmap struct {
		Phases []Phase `json:"phases"`
	} `json:"roadmap"`
	Glossary []Term   `json:"glossary"`
	Lessons  []Lesson `json:"lessons"`
	Labs     []Lab    `json:"labs"`
}

// Phase is a stage of the course.
type Phase struct {
	ID      int    `json:"id"`
	Title   string `json:"title"`
	Goal    string `json:"goal"`
	Modules []struct {
		ID      string `json:"id"`
		Title   string `json:"title"`
		Lessons []struct {
			ID string `json:"id"`
		} `json:"lessons"`
	} `json:"modules"`
}

// Term is a glossary entry.
type Term struct {
	ID    string `json:"id"`
	Term  string `json:"term"`
	En    string `json:"en"`
	Short string `json:"short"`
}

// Lesson has its text as HTML.
type Lesson struct {
	ID       string   `json:"id"`
	Phase    int      `json:"phase"`
	Module   string   `json:"module"`
	Title    string   `json:"title"`
	Minutes  int      `json:"minutes"`
	Concepts []string `json:"concepts"`
	Sources  []Source `json:"sources"`
	Cards    []Card   `json:"cards"`
	HTML     struct {
		Main  string `json:"main"`
		Plain string `json:"plain"`
	} `json:"html"`
	Questions []Question `json:"questions"`
}

// Boss is the kind of a lab that is the project of its phase.
const Boss = "boss"

// Lab is a practical task that Claude reviews.
type Lab struct {
	ID       string      `json:"id"`
	Kind     string      `json:"kind"`
	Phase    int         `json:"phase"`
	After    string      `json:"after"`
	Title    string      `json:"title"`
	XP       int         `json:"xp"`
	HTML     string      `json:"html"`
	Evidence []string    `json:"evidence"`
	Rubric   []Criterion `json:"rubric"`
	Sources  []Source    `json:"sources"`
}

// Criterion is one thing a lab has to show.
type Criterion struct {
	ID        string `json:"id"`
	Criterion string `json:"criterion"`
}

// Source is where the facts of a lesson come from.
type Source struct {
	Title string `json:"title"`
	URL   string `json:"url"`
}

// Card is a review card of a lesson.
type Card struct {
	ID      string `json:"id"`
	Concept string `json:"concept"`
	Front   string `json:"front"`
	Back    string `json:"back"`
}

// Question is a test question. Answer is a number or a list of option indexes, depending on Type.
type Question struct {
	ID          string          `json:"id"`
	Type        string          `json:"type"`
	Prompt      string          `json:"prompt"`
	Options     []string        `json:"options"`
	Answer      json.RawMessage `json:"answer"`
	Unit        string          `json:"unit"`
	Explanation string          `json:"explanation"`
}

// AnswerText turns a raw answer into words. It returns the raw JSON if the options do not fit.
func (q Question) AnswerText(raw json.RawMessage) string {
	if q.Type == "numeric" {
		return strings.TrimSpace(string(raw) + " " + q.Unit)
	}
	var many []int
	if json.Unmarshal(raw, &many) != nil {
		one, err := strconv.Atoi(string(raw))
		if err != nil {
			return string(raw)
		}
		many = []int{one}
	}
	words := make([]string, len(many))
	for i, n := range many {
		if n < 0 || n >= len(q.Options) {
			return string(raw)
		}
		words[i] = q.Options[n]
	}
	if q.Type == "order" {
		return strings.Join(words, " → ")
	}
	return strings.Join(words, "; ")
}

// Lesson finds a lesson by its id.
func (b *Bundle) Lesson(id string) (Lesson, bool) {
	for _, l := range b.Lessons {
		if l.ID == id {
			return l, true
		}
	}
	return Lesson{}, false
}

// TermName returns the id itself for concepts without a glossary entry.
func (b *Bundle) TermName(id string) string {
	for _, t := range b.Glossary {
		if t.ID == id {
			return t.Term
		}
	}
	return id
}

// Loader downloads the bundle from the published app, so new lessons need no new server.
type Loader struct {
	url  string
	http *http.Client

	mu      sync.Mutex
	bundle  *Bundle
	etag    string
	checked time.Time
}

// NewLoader reads from the app at publicURL. transport may be nil.
func NewLoader(publicURL string, transport http.RoundTripper) *Loader {
	return &Loader{url: publicURL + "/content/bundle.json", http: &http.Client{Transport: transport, Timeout: timeout}}
}

// Get returns the current bundle. If the app cannot be reached, an older copy is good enough.
func (l *Loader) Get(ctx context.Context) (*Bundle, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.bundle != nil && time.Since(l.checked) < refreshAfter {
		return l.bundle, nil
	}
	err := l.refresh(ctx)
	if err != nil && l.bundle == nil {
		return nil, fmt.Errorf("load content: %w", err)
	}
	if err != nil {
		slog.WarnContext(ctx, "content not refreshed", "error", err)
	}
	l.checked = time.Now()
	return l.bundle, nil
}

func (l *Loader) refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, l.url, nil)
	if err != nil {
		return err
	}
	if l.etag != "" {
		req.Header.Set("If-None-Match", l.etag)
	}
	res, err := l.http.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	switch res.StatusCode {
	case http.StatusNotModified:
		return nil
	case http.StatusOK:
	default:
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	var b Bundle
	if err := json.NewDecoder(res.Body).Decode(&b); err != nil {
		return err
	}
	l.bundle, l.etag = &b, res.Header.Get("ETag")
	return nil
}
