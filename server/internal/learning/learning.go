// Package learning computes progress and cards from the event log.
//
// It repeats app/src/core/progress.ts and cards.ts, because the app needs them offline. Both are
// tested with the cases in testdata/progress.json, so a change on one side fails the other.
package learning

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // The container has no time zones of its own.

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

const (
	xpLesson        = 10
	xpCorrectAnswer = 4
	xpQuizMax       = 20
	xpReview        = 2

	// weakFrom is how many misses make a concept weak.
	weakFrom = 2
)

// Zone is where the learner lives. Their calendar days start there.
func Zone() (*time.Location, error) { return time.LoadLocation("Europe/Kyiv") }

var levels = []Level{
	{1, "LLM-користувач", 0},
	{2, "LLM-практик", 500},
	{3, "Serving-інженер", 1500},
	{4, "GPU-оператор", 3500},
	{5, "Platform-інженер", 6000},
	{6, "Platform Architect", 9000},
}

// Level is a named range of XP.
type Level struct {
	Number int    `json:"number"`
	Title  string `json:"title"`
	From   int    `json:"-"`
}

// Answer is an answer to a test question.
type Answer struct {
	LessonID   string          `json:"lessonId"`
	QuestionID string          `json:"questionId"`
	Answer     json.RawMessage `json:"answer"`
	Correct    bool            `json:"correct"`
	Concepts   []string        `json:"concepts"`

	Day            string `json:"-"`
	ContentVersion string `json:"-"`
}

// Question is what the learner asked Claude.
type Question struct {
	Question string   `json:"question"`
	Answer   string   `json:"answer"`
	Concepts []string `json:"concepts"`
	Day      string   `json:"-"`
}

// LabReview is Claude's verdict on a lab. The server writes XP, so a tool cannot choose it.
type LabReview struct {
	LabID    string  `json:"labId"`
	Verdict  string  `json:"verdict"`
	Scores   []Score `json:"scores"`
	Feedback string  `json:"feedback"`
	Quote    string  `json:"quote"`
	XP       int     `json:"xp"`
	Day      string  `json:"-"`
}

// Passed is the verdict that earns XP.
const Passed = "passed"

// Score says if one criterion is met.
type Score struct {
	Criterion string `json:"criterion"`
	Met       bool   `json:"met"`
	Comment   string `json:"comment"`
}

// Card is a review card with the time it is due.
type Card struct {
	content.Card
	Source string
	Due    time.Time
}

// State is everything the log says about the learner.
type State struct {
	Done, Read    map[string]bool
	Known         map[string]bool // Skipped after the placement test.
	XP            int
	Level         Level
	NextLevelAt   int // 0 at the top level.
	Streak        int
	Weak          []string
	FinishedToday bool
	Answers       []Answer
	Questions     []Question
	LabReviews    []LabReview
	PassedLabs    map[string]bool
	Profile       map[string]string

	due     map[string]time.Time
	created map[string]content.Card
}

// Behind says if the lesson is finished, or skipped after the placement test.
func (s *State) Behind(lessonID string) bool { return s.Done[lessonID] || s.Known[lessonID] }

// LessonsLeft counts the lessons before a lab. A boss waits for the whole phase.
func (s *State) LessonsLeft(b *content.Bundle, l content.Lab) int {
	needed := []string{l.After}
	if l.Kind == content.Boss {
		needed = nil
		for _, p := range b.Roadmap.Phases {
			if p.ID != l.Phase {
				continue
			}
			for _, m := range p.Modules {
				for _, lesson := range m.Lessons {
					needed = append(needed, lesson.ID)
				}
			}
		}
	}
	return len(slices.DeleteFunc(needed, s.Behind))
}

// Compute replays the log. today is the learner's calendar day.
func Compute(events []store.Event, today string) (*State, error) {
	events = slices.Clone(events)
	slices.SortStableFunc(events, func(a, b store.Event) int { return cmp.Compare(a.ClientTS, b.ClientTS) })

	s := &State{
		Done: map[string]bool{}, Read: map[string]bool{}, Known: map[string]bool{}, Profile: map[string]string{},
		PassedLabs: map[string]bool{},
		due:        map[string]time.Time{}, created: map[string]content.Card{},
	}
	activeDays, answered := map[string]bool{}, map[string]bool{}
	quizXP, misses := map[string]int{}, map[string]int{}
	reviews, labXP := 0, 0

	for _, e := range events {
		// The same key can have another type in another event: correct is a number in quiz_completed.
		var p struct {
			LessonID string   `json:"lessonId"`
			Known    []string `json:"known"`
			CardID   string   `json:"cardId"`
			Front    string   `json:"front"`
			Back     string   `json:"back"`
			Concept  string   `json:"concept"`
			State    struct {
				Due time.Time `json:"due"`
			} `json:"state"`
		}
		var a Answer
		var q Question
		var lab LabReview
		var profile map[string]string
		var into any = &p
		switch e.Type {
		case "quiz_answered":
			into = &a
		case "question_logged":
			into = &q
		case "lab_reviewed":
			into = &lab
		case "profile_saved":
			into = &profile
		}
		if err := json.Unmarshal(e.Payload, into); err != nil {
			return nil, fmt.Errorf("event %s: %w", e.ID, err)
		}
		switch e.Type {
		case "lesson_completed":
			s.Read[p.LessonID] = true
		case "quiz_answered":
			key := a.LessonID + "/" + a.QuestionID
			// Only the first answer to a question earns XP.
			if a.Correct && !answered[key] {
				quizXP[a.LessonID] = min(quizXP[a.LessonID]+xpCorrectAnswer, xpQuizMax)
			}
			answered[key] = true
			for _, c := range a.Concepts {
				if a.Correct {
					misses[c] = max(0, misses[c]-1)
				} else {
					misses[c]++
				}
			}
			a.Day, a.ContentVersion = e.LocalDay, e.ContentVersion
			s.Answers = append(s.Answers, a)
		case "quiz_completed":
			s.Done[p.LessonID] = true
			activeDays[e.LocalDay] = true
			s.FinishedToday = s.FinishedToday || e.LocalDay == today
		case "placement_completed":
			for _, id := range p.Known {
				s.Known[id] = true
			}
			activeDays[e.LocalDay] = true
		case "weak_concept_marked":
			misses[p.Concept] = max(weakFrom, misses[p.Concept])
		case "card_added", "card_created":
			if _, ok := s.due[p.CardID]; !ok {
				added, err := time.Parse(time.RFC3339, e.ClientTS)
				if err != nil {
					return nil, fmt.Errorf("event %s: %w", e.ID, err)
				}
				s.due[p.CardID] = added
			}
			if e.Type == "card_created" {
				s.created[p.CardID] = content.Card{ID: p.CardID, Concept: p.Concept, Front: p.Front, Back: p.Back}
			}
		case "card_reviewed":
			reviews++
			activeDays[e.LocalDay] = true
			s.due[p.CardID] = p.State.Due
		case "card_removed":
			delete(s.created, p.CardID)
		case "question_logged":
			q.Day = e.LocalDay
			s.Questions = append(s.Questions, q)
		case "lab_reviewed":
			lab.Day = e.LocalDay
			s.LabReviews = append(s.LabReviews, lab)
			if lab.Verdict == Passed && !s.PassedLabs[lab.LabID] {
				s.PassedLabs[lab.LabID] = true
				labXP += lab.XP
			}
		case "profile_saved":
			// Skipping the questions on a second device must not hide the earlier answers.
			if slices.ContainsFunc(slices.Collect(maps.Values(profile)), func(a string) bool { return strings.TrimSpace(a) != "" }) {
				s.Profile = profile
			}
		}
	}

	s.XP = len(s.Read)*xpLesson + reviews*xpReview + labXP
	for _, xp := range quizXP {
		s.XP += xp
	}
	for i, l := range levels {
		if s.XP >= l.From {
			s.Level, s.NextLevelAt = l, 0
			if i+1 < len(levels) {
				s.NextLevelAt = levels[i+1].From
			}
		}
	}
	for c, n := range misses {
		if n >= weakFrom {
			s.Weak = append(s.Weak, c)
		}
	}
	slices.Sort(s.Weak)
	var err error
	s.Streak, err = streak(activeDays, today)
	return s, err
}

// DueCards returns the cards to review until the end of the day of now, the oldest first.
func (s *State) DueCards(b *content.Bundle, now time.Time) []Card {
	all := []Card{}
	for _, l := range b.Lessons {
		for _, c := range l.Cards {
			all = append(all, Card{Card: c, Source: "lesson"})
		}
	}
	for _, t := range b.Glossary {
		front := fmt.Sprintf("Що таке %s (%s)?", t.Term, t.En)
		all = append(all, Card{Card: content.Card{ID: "term:" + t.ID, Concept: t.ID, Front: front, Back: t.Short}, Source: "glossary"})
	}
	for _, id := range slices.Sorted(maps.Keys(s.created)) {
		all = append(all, Card{Card: s.created[id], Source: "claude"})
	}
	y, m, d := now.Date()
	end := time.Date(y, m, d+1, 0, 0, 0, 0, now.Location())
	due := []Card{}
	for _, c := range all {
		if at, ok := s.due[c.ID]; ok && at.Before(end) {
			c.Due = at
			due = append(due, c)
		}
	}
	slices.SortStableFunc(due, func(a, b Card) int { return a.Due.Compare(b.Due) })
	return due
}

// streak counts active days in a row. One missed day per week, Monday to Sunday, does not break it.
func streak(active map[string]bool, today string) (int, error) {
	if len(active) == 0 {
		return 0, nil
	}
	first := slices.Min(slices.Collect(maps.Keys(active)))
	day, err := time.Parse(time.DateOnly, today)
	if err != nil {
		return 0, fmt.Errorf("today: %w", err)
	}
	// Today still can be done, so an inactive today is not a miss.
	if !active[today] {
		day = day.AddDate(0, 0, -1)
	}
	count, frozen := 0, map[time.Time]bool{}
	for ; day.Format(time.DateOnly) >= first; day = day.AddDate(0, 0, -1) {
		if active[day.Format(time.DateOnly)] {
			count++
			continue
		}
		monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
		if frozen[monday] {
			break
		}
		frozen[monday] = true
	}
	return count, nil
}
