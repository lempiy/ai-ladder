package reminder

import (
	"testing"
	"time"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
)

func TestPlural(t *testing.T) {
	t.Parallel()
	for n, want := range map[int]string{1: "1 день", 2: "2 дні", 4: "4 дні", 5: "5 днів", 11: "11 днів", 12: "12 днів", 14: "14 днів", 21: "21 день", 22: "22 дні", 111: "111 днів"} {
		if got := plural(n, "день", "дні", "днів"); got != want {
			t.Errorf("got %s, want %s", got, want)
		}
	}
}

func TestNothingToRemindOf(t *testing.T) {
	t.Parallel()
	state, err := learning.Compute(nil, "2026-12-23")
	if err != nil {
		t.Fatal(err)
	}
	if m, ok := compose(state, &content.Bundle{}, time.Now()); ok {
		t.Errorf("message %+v", m)
	}
}
