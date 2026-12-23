package reminder

import (
	"fmt"
	"strings"
	"time"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
)

// message is what the service worker in app/public/push-sw.js shows.
type message struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	URL   string `json:"url"`
}

// compose names what waits today. ok is false if nothing does.
func compose(s *learning.State, b *content.Bundle, now time.Time) (m message, ok bool) {
	var parts []string
	for _, l := range b.Lessons {
		if s.Behind(l.ID) {
			continue
		}
		m = message{Title: l.Title, URL: "/#/lesson/" + l.ID}
		if s.Read[l.ID] {
			m.URL = "/#/quiz/" + l.ID
			parts = append(parts, "лишився тест")
		} else {
			parts = append(parts, "15 хв")
		}
		break
	}
	due := len(s.DueCards(b, now))
	if m.Title == "" {
		if due == 0 {
			return message{}, false
		}
		m = message{Title: "Повторення", URL: "/#/review"}
	}
	if s.Streak > 0 {
		parts = append(parts, "серія "+plural(s.Streak, "день", "дні", "днів"))
	}
	if due > 0 {
		parts = append(parts, plural(due, "картка чекає", "картки чекають", "карток чекають"))
	}
	m.Body = strings.Join(parts, " · ")
	return m, true
}

func plural(n int, one, few, many string) string {
	word := many
	switch {
	case n%10 == 1 && n%100 != 11:
		word = one
	case n%10 >= 2 && n%10 <= 4 && (n%100 < 12 || n%100 > 14):
		word = few
	}
	return fmt.Sprintf("%d %s", n, word)
}
