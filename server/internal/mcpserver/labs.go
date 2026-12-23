package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
)

const needsWork = "needs_work"

type labIn struct {
	ID string `json:"id" jsonschema:"lab id from get_current_topic, for example p1-lab1-local-model"`
}

type labOut struct {
	lessonRef
	Kind     string           `json:"kind" jsonschema:"lab, or boss: the project that ends a stage"`
	Left     int              `json:"lessons_left" jsonschema:"lessons to finish first; a boss cannot be reviewed before it is 0"`
	XP       int              `json:"xp" jsonschema:"added by the app when the lab is passed for the first time"`
	Passed   bool             `json:"passed"`
	Task     string           `json:"task" jsonschema:"HTML"`
	Evidence []string         `json:"evidence" jsonschema:"what the learner has to show"`
	Rubric   []criterionOut   `json:"rubric"`
	Sources  []content.Source `json:"sources"`
	Reviews  []labReviewOut   `json:"reviews" jsonschema:"earlier reviews, newest first"`
}

type criterionOut struct {
	ID        string `json:"id"`
	Criterion string `json:"criterion"`
}

type labReviewOut struct {
	Day      string     `json:"day"`
	Verdict  string     `json:"verdict"`
	Scores   []scoreRow `json:"scores"`
	Feedback string     `json:"feedback"`
	Quote    string     `json:"evidence_quote"`
}

type scoreRow struct {
	Criterion string `json:"criterion_id" jsonschema:"id from the rubric"`
	Met       bool   `json:"met" jsonschema:"true only if the learner has shown evidence"`
	Comment   string `json:"comment" jsonschema:"why, up to 500 characters"`
}

func (c *call) lab(id string) (content.Lab, error) {
	ids := make([]string, len(c.bundle.Labs))
	for i, l := range c.bundle.Labs {
		if l.ID == id {
			return l, nil
		}
		ids[i] = l.ID
	}
	return content.Lab{}, inputError("no such lab. Labs: " + strings.Join(ids, ", "))
}

// locked is only for bosses: an ordinary lab may be done early.
func (c *call) locked(l content.Lab) bool {
	return l.Kind == content.Boss && c.LessonsLeft(c.bundle, l) > 0
}

func getLab(_ context.Context, c *call, in labIn) (labOut, error) {
	l, err := c.lab(in.ID)
	if err != nil {
		return labOut{}, err
	}
	out := labOut{
		lessonRef: lessonRef{l.ID, l.Title}, Kind: l.Kind, Left: c.LessonsLeft(c.bundle, l), XP: l.XP, Passed: c.PassedLabs[l.ID],
		Task: appTags.ReplaceAllString(l.HTML, ""), Evidence: l.Evidence, Sources: l.Sources,
		Rubric: []criterionOut{}, Reviews: []labReviewOut{},
	}
	for _, r := range l.Rubric {
		out.Rubric = append(out.Rubric, criterionOut(r))
	}
	for _, r := range slices.Backward(c.LabReviews) {
		if r.LabID != l.ID {
			continue
		}
		row := labReviewOut{Day: r.Day, Verdict: r.Verdict, Scores: []scoreRow{}, Feedback: r.Feedback, Quote: r.Quote}
		for _, s := range r.Scores {
			row.Scores = append(row.Scores, scoreRow(s))
		}
		out.Reviews = append(out.Reviews, row)
	}
	return out, nil
}

type reviewIn struct {
	Lab      string     `json:"lab_id"`
	Verdict  string     `json:"verdict" jsonschema:"passed if every criterion is met, otherwise needs_work"`
	Scores   []scoreRow `json:"scores" jsonschema:"exactly one entry for every criterion of the rubric"`
	Feedback string     `json:"feedback" jsonschema:"for the learner, in Ukrainian: what is good and what to improve, with hints and not the solution, up to 3000 characters"`
	Quote    string     `json:"evidence_quote" jsonschema:"the learner's own numbers or words the verdict rests on, up to 1000 characters"`
}

type reviewOut struct {
	savedOut
	XP int `json:"xp_earned"`
}

func submitLabReview(ctx context.Context, c *call, in reviewIn) (reviewOut, error) {
	l, err := c.lab(in.Lab)
	if err != nil {
		return reviewOut{}, err
	}
	if c.PassedLabs[l.ID] {
		return reviewOut{}, inputError("this lab is already passed, the review is not saved")
	}
	if c.locked(l) {
		return reviewOut{}, inputError(fmt.Sprintf("the boss opens after all lessons of the stage, %d left; the review is not saved", c.LessonsLeft(c.bundle, l)))
	}
	fields := []field{{"feedback", &in.Feedback, 3000, true}, {"evidence_quote", &in.Quote, 1000, true}}
	for i := range in.Scores {
		fields = append(fields, field{"comment", &in.Scores[i].Comment, 500, true})
	}
	if err := c.check(fields...); err != nil {
		return reviewOut{}, err
	}
	scores, met := []learning.Score{}, true
	for _, r := range l.Rubric {
		var found []scoreRow
		for _, s := range in.Scores {
			if s.Criterion == r.ID {
				found = append(found, s)
			}
		}
		if len(found) != 1 {
			return reviewOut{}, inputError(fmt.Sprintf("criterion %q needs exactly one score, got %d", r.ID, len(found)))
		}
		scores = append(scores, learning.Score(found[0]))
		met = met && found[0].Met
	}
	if len(in.Scores) != len(l.Rubric) {
		return reviewOut{}, inputError("scores has criteria that are not in the rubric")
	}
	// The verdict follows from the scores, so a friendly "passed" with a gap does not get through.
	if want := map[bool]string{true: learning.Passed, false: needsWork}[met]; in.Verdict != want {
		return reviewOut{}, inputError(fmt.Sprintf("these scores mean the verdict %q, got %q", want, in.Verdict))
	}
	review := learning.LabReview{
		LabID: l.ID, Verdict: in.Verdict, Scores: scores, Feedback: in.Feedback, Quote: in.Quote, XP: l.XP,
	}
	key, err := json.Marshal(review)
	if err != nil {
		return reviewOut{}, err
	}
	saved, err := c.write(ctx, "lab_reviewed", c.today()+string(key), review)
	out := reviewOut{savedOut: savedOut{saved}}
	if saved && met {
		out.XP = l.XP
	}
	return out, err
}
