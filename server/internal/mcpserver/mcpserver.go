// Package mcpserver gives Claude tools to see what the learner studies and to leave notes for them.
//
// Tools never change progress: they can only add cards, weak concepts, questions and lab reviews, as
// events in the same log the app uses. XP follows from the log by the rules in package learning.
package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"
	_ "time/tzdata" // The container has no time zones of its own.

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	timeZone = "Europe/Kyiv"
	maxBody  = 64 << 10
	// The log cannot be cleaned, so a tool stuck in a loop must stop early.
	maxWritesPerDay = 50
)

const instructions = `AI Ladder is a personal course that turns a senior backend engineer into an AI Platform Engineer. The learner reads and writes Ukrainian; keep technical terms in English.
Before answering a question about the course, call get_current_topic and get_learner_profile. Before explaining a mistake, call get_quiz_history with wrong_only.
Do not reveal answers to test questions the learner has not answered yet. Offer to save a card, a weak concept or a question; do it when the learner agrees.
When asked for a simpler explanation or another analogy, use everyday life without IT terms, not the analogy from the lesson, and say where it breaks. When asked to check understanding, let the learner explain first, then point at the gaps without rewriting the explanation.
To review a lab, call get_lab and compare the learner's evidence with every criterion. "I did it" is not evidence. If something is missing, give hints and not the solution. Base the verdict on the learner's own numbers, tell the learner, then call submit_lab_review.`

// Writes lists the event types that only this server may add.
var Writes = map[string]bool{
	"card_created":        true,
	"weak_concept_marked": true,
	"question_logged":     true,
	"lab_reviewed":        true,
}

type server struct {
	store   *store.Store
	content *content.Loader
	zone    *time.Location
	calls   metric.Int64Counter
	latency metric.Float64Histogram
}

// New returns the MCP endpoint. It expects the user of a checked access token in the request.
func New(s *store.Store, c *content.Loader) (http.Handler, error) {
	zone, err := time.LoadLocation(timeZone)
	if err != nil {
		return nil, err
	}
	meter := otel.Meter("ai-ladder")
	calls, err1 := meter.Int64Counter("ladder.mcp.calls", metric.WithDescription("Tool calls by tool and result"))
	latency, err2 := meter.Float64Histogram("ladder.mcp.duration", metric.WithUnit("s"))
	if err := errors.Join(err1, err2); err != nil {
		return nil, err
	}
	srv := mcp.NewServer(&mcp.Implementation{Name: "ai-ladder", Title: "AI Ladder", Version: "1.0.0"},
		&mcp.ServerOptions{Instructions: instructions, Capabilities: &mcp.ServerCapabilities{Tools: &mcp.ToolCapabilities{}}})
	h := &server{s, c, zone, calls, latency}
	h.addTools(srv)
	return mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return srv }, &mcp.StreamableHTTPOptions{
		// Cloud Run may stop the instance between two calls, so nothing is kept in memory.
		Stateless:           true,
		JSONResponse:        true,
		MaxRequestBodyBytes: maxBody,
		// Access needs a token, so a page that rebinds DNS to localhost gets nothing.
		DisableLocalhostProtection: true,
	}), nil
}

// call is what every tool needs.
type call struct {
	*learning.State
	server *server
	user   string
	bundle *content.Bundle
	events []store.Event
	now    time.Time
}

// inputError is a mistake Claude can fix. Other errors are hidden from it.
type inputError string

func (e inputError) Error() string { return string(e) }

func add[In, Out any](h *server, srv *mcp.Server, tool *mcp.Tool, run func(context.Context, *call, In) (Out, error)) {
	mcp.AddTool(srv, tool, func(ctx context.Context, req *mcp.CallToolRequest, in In) (*mcp.CallToolResult, Out, error) {
		start := time.Now()
		var out Out
		c, err := h.load(ctx, req)
		if err == nil {
			out, err = run(ctx, c, in)
		}
		result := "ok"
		var mistake inputError
		switch {
		case errors.As(err, &mistake):
			result = "rejected"
		case err != nil:
			result = "error"
		}
		// The audit log: who did what, without the learner's words.
		attrs := []any{"tool", tool.Name, "result", result, "duration", time.Since(start)}
		if c != nil {
			attrs = append(attrs, "user", c.user)
		}
		if err != nil {
			attrs = append(attrs, "error", err)
		}
		slog.InfoContext(ctx, "mcp call", attrs...)
		labels := metric.WithAttributes(attribute.String("tool", tool.Name), attribute.String("result", result))
		h.calls.Add(ctx, 1, labels)
		h.latency.Record(ctx, time.Since(start).Seconds(), labels)
		if result == "error" {
			err = errors.New("AI Ladder could not answer. Try again in a minute")
		}
		return nil, out, err
	})
}

func (h *server) load(ctx context.Context, req *mcp.CallToolRequest) (*call, error) {
	if req.Extra == nil || req.Extra.TokenInfo == nil || req.Extra.TokenInfo.UserID == "" {
		return nil, errors.New("no user in the request")
	}
	c := &call{server: h, user: req.Extra.TokenInfo.UserID, now: time.Now().In(h.zone)}
	var err error
	if c.bundle, err = h.content.Get(ctx); err != nil {
		return c, err
	}
	if c.events, err = h.store.Events(ctx, c.user); err != nil {
		return c, err
	}
	c.State, err = learning.Compute(c.events, c.today())
	return c, err
}

func (c *call) today() string { return c.now.Format(time.DateOnly) }

// write adds one event. The same key adds it only once, so Claude can safely repeat a call.
func (c *call) write(ctx context.Context, kind, key string, payload any) (added bool, err error) {
	written := 0
	for _, e := range c.events {
		if Writes[e.Type] && e.LocalDay == c.today() {
			written++
		}
	}
	if written >= maxWritesPerDay {
		return false, inputError(fmt.Sprintf("the limit of %d notes a day is reached", maxWritesPerDay))
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return false, err
	}
	n, err := c.server.store.AddEvents(ctx, c.user, []store.Event{{
		ID:             noteID(kind, key),
		Type:           kind,
		Payload:        raw,
		ClientTS:       c.now.UTC().Format("2006-01-02T15:04:05.000Z"),
		LocalDay:       c.today(),
		ContentVersion: c.bundle.Version,
	}})
	return n > 0, err
}

func noteID(kind, key string) string {
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte(kind+"\x00"+key)).String()
}
