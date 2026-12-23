package learning_test

import (
	"encoding/json"
	"maps"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
	"github.com/lempiy/ai-ladder/server/internal/store"
)

type want struct {
	XP            int      `json:"xp"`
	Level         int      `json:"level"`
	Streak        int      `json:"streak"`
	Done          []string `json:"done"`
	Known         []string `json:"known"`
	FinishedToday bool     `json:"finishedToday"`
	Weak          []string `json:"weak"`
	Due           []string `json:"due"`
	Labs          []string `json:"labs"`
}

// The app runs the same cases in app/src/core/progress.test.ts.
func TestSameRulesAsInTheApp(t *testing.T) {
	t.Parallel()
	raw, err := os.ReadFile("../../../testdata/progress.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Today string    `json:"today"`
		Now   time.Time `json:"now"`
		Cards []string  `json:"cards"`
		Cases []struct {
			Name   string `json:"name"`
			Events []struct {
				store.Event
				Repeat int `json:"repeat"`
			} `json:"events"`
			Want want `json:"want"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}
	var lesson content.Lesson
	for _, id := range shared.Cards {
		lesson.Cards = append(lesson.Cards, content.Card{ID: id})
	}
	bundle := &content.Bundle{Lessons: []content.Lesson{lesson}}

	if len(shared.Cases) == 0 {
		t.Fatal("no cases")
	}
	for _, c := range shared.Cases {
		t.Run(c.Name, func(t *testing.T) {
			t.Parallel()
			var log []store.Event
			for _, e := range c.Events {
				for range max(1, e.Repeat) {
					log = append(log, e.Event)
				}
			}
			s, err := learning.Compute(log, shared.Today)
			if err != nil {
				t.Fatal(err)
			}
			got := want{
				XP: s.XP, Level: s.Level.Number, Streak: s.Streak, FinishedToday: s.FinishedToday,
				Done:  append([]string{}, slices.Sorted(maps.Keys(s.Done))...),
				Known: append([]string{}, slices.Sorted(maps.Keys(s.Known))...),
				Weak:  append([]string{}, s.Weak...), Due: []string{},
				Labs: append([]string{}, slices.Sorted(maps.Keys(s.PassedLabs))...),
			}
			for _, card := range s.DueCards(bundle, shared.Now) {
				got.Due = append(got.Due, card.ID)
			}
			if !reflect.DeepEqual(got, c.Want) {
				t.Errorf("got  %+v\nwant %+v", got, c.Want)
			}
		})
	}
}
