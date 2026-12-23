package mcpserver

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/lempiy/ai-ladder/server/internal/content"
	"github.com/lempiy/ai-ladder/server/internal/learning"
)

const (
	maxAnswers   = 50
	maxQuestions = 5
)

func (h *server) addTools(srv *mcp.Server) {
	no := false
	read := func(name, title, description string) *mcp.Tool {
		return &mcp.Tool{
			Name: name, Title: title, Description: description,
			Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: &no},
		}
	}
	write := func(name, title, description string) *mcp.Tool {
		return &mcp.Tool{
			Name: name, Title: title, Description: description,
			Annotations: &mcp.ToolAnnotations{DestructiveHint: &no, IdempotentHint: true, OpenWorldHint: &no},
		}
	}

	add(h, srv, read("get_current_topic", "Поточна тема",
		"What the learner studies now: stage, module, next lesson and next lab, whether today's session is done, cards due today, and recent questions to Claude."), currentTopic)
	add(h, srv, read("get_lesson", "Урок",
		"One lesson: its text, the plain-words version, concepts with definitions, and sources. Test questions are not included."), lesson)
	add(h, srv, read("get_progress", "Прогрес",
		"Finished lessons, lessons skipped as known, passed labs, XP, level, streak in days, and weak concepts."), progress)
	add(h, srv, read("get_quiz_history", "Відповіді на тести",
		"The learner's answers to test questions with the correct answer and explanation, newest first, at most 50."), quizHistory)
	add(h, srv, read("get_due_reviews", "Картки на сьогодні",
		"Review cards due today, with both sides. Ask the front first and do not show the back until the learner answers."), dueReviews)
	add(h, srv, read("get_learner_profile", "Профіль",
		"The learner's own words about how they learn best, what puts them off, what feedback suits them, and their weak concepts."), profile)

	add(h, srv, read("get_lab", "Лабораторна",
		"A practical lab, or the boss that ends a stage: the task, the evidence the learner has to show, the criteria, and earlier reviews."), getLab)

	add(h, srv, write("add_flashcard", "Додати картку",
		"Adds a review card. It appears in the app at the next sync. One fact per card, in Ukrainian."), addFlashcard)
	add(h, srv, write("mark_weak_concept", "Позначити слабкий концепт",
		"Marks a concept the learner misunderstands, so tests ask about it more. It clears once they answer correctly."), markWeak)
	add(h, srv, write("log_question", "Зберегти питання",
		"Saves a question the learner asked, with a short answer, so they can return to it in the app."), logQuestion)
	add(h, srv, write("submit_lab_review", "Записати рецензію",
		"Save the review of a lab after comparing the learner's evidence with get_lab. The app shows it and adds XP for the first pass."), submitLabReview)
}

type none struct{}

type concept struct {
	ID   string `json:"id"`
	Term string `json:"term"`
}

func (c *call) concepts(ids []string) []concept {
	out := make([]concept, len(ids))
	for i, id := range ids {
		out[i] = concept{id, c.bundle.TermName(id)}
	}
	return out
}

type lessonRef struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type topicOut struct {
	Phase         string        `json:"phase,omitempty"`
	Goal          string        `json:"goal,omitempty"`
	Module        string        `json:"module,omitempty"`
	Lesson        *lessonRef    `json:"lesson,omitempty" jsonschema:"the next lesson; missing when no published lesson is left"`
	Lab           *lessonRef    `json:"next_lab,omitempty" jsonschema:"the next lab that is not passed, or the boss (project) of the stage once all its lessons are behind; details are in get_lab"`
	AlreadyRead   bool          `json:"already_read" jsonschema:"the lesson is read but its test is not finished"`
	LastLesson    *lessonRef    `json:"last_finished_lesson,omitempty"`
	FinishedToday bool          `json:"session_finished_today"`
	DueCards      int           `json:"cards_due_today"`
	Questions     []questionOut `json:"recent_questions"`
}

type questionOut struct {
	Day      string `json:"day"`
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

func currentTopic(_ context.Context, c *call, _ none) (topicOut, error) {
	out := topicOut{
		FinishedToday: c.FinishedToday,
		DueCards:      len(c.DueCards(c.bundle, c.now)),
		Questions:     []questionOut{},
	}
	for _, l := range c.bundle.Lessons {
		if c.Done[l.ID] {
			out.LastLesson = &lessonRef{l.ID, l.Title}
			continue
		}
		if out.Lesson != nil || c.Known[l.ID] {
			continue
		}
		out.Lesson, out.AlreadyRead = &lessonRef{l.ID, l.Title}, c.Read[l.ID]
		for _, p := range c.bundle.Roadmap.Phases {
			if p.ID != l.Phase {
				continue
			}
			out.Phase, out.Goal = p.Title, p.Goal
			for _, m := range p.Modules {
				if m.ID == l.Module {
					out.Module = m.Title
				}
			}
		}
	}
	for _, l := range c.bundle.Labs {
		if !c.PassedLabs[l.ID] && !c.locked(l) {
			out.Lab = &lessonRef{l.ID, l.Title}
			break
		}
	}
	for _, q := range slices.Backward(c.Questions) {
		if len(out.Questions) == maxQuestions {
			break
		}
		out.Questions = append(out.Questions, questionOut{q.Day, q.Question, q.Answer})
	}
	return out, nil
}

type lessonIn struct {
	ID string `json:"id" jsonschema:"lesson id, for example p1-l08-kv-cache"`
}

type lessonOut struct {
	lessonRef
	Finished bool             `json:"finished"`
	Text     string           `json:"text" jsonschema:"HTML"`
	Plain    string           `json:"plain_words" jsonschema:"the same topic for a non-technical reader, HTML"`
	Concepts []concept        `json:"concepts"`
	Terms    []termOut        `json:"terms"`
	Sources  []content.Source `json:"sources"`
}

type termOut struct {
	concept
	En    string `json:"en"`
	Short string `json:"definition"`
}

var (
	// Glossary buttons and scroll containers mean nothing outside the app.
	appTags  = regexp.MustCompile(`</?(?:button|div)\b[^>]*>`)
	termRefs = regexp.MustCompile(`data-term="([^"]+)"`)
)

func lesson(_ context.Context, c *call, in lessonIn) (lessonOut, error) {
	l, ok := c.bundle.Lesson(in.ID)
	if !ok {
		ids := make([]string, len(c.bundle.Lessons))
		for i, l := range c.bundle.Lessons {
			ids[i] = l.ID
		}
		return lessonOut{}, inputError("no such lesson. Lessons: " + strings.Join(ids, ", "))
	}
	out := lessonOut{
		lessonRef: lessonRef{l.ID, l.Title},
		Finished:  c.Done[l.ID],
		Text:      appTags.ReplaceAllString(l.HTML.Main, ""),
		Plain:     appTags.ReplaceAllString(l.HTML.Plain, ""),
		Concepts:  c.concepts(l.Concepts),
		Terms:     []termOut{},
		Sources:   l.Sources,
	}
	used := map[string]bool{}
	for _, m := range termRefs.FindAllStringSubmatch(l.HTML.Main+l.HTML.Plain, -1) {
		used[m[1]] = true
	}
	for _, t := range c.bundle.Glossary {
		if used[t.ID] {
			out.Terms = append(out.Terms, termOut{concept{t.ID, t.Term}, t.En, t.Short})
		}
	}
	return out, nil
}

type progressOut struct {
	Finished      []lessonRef    `json:"finished_lessons"`
	Known         []lessonRef    `json:"known_lessons" jsonschema:"skipped after the placement test, only their cards are reviewed"`
	Published     int            `json:"published_lessons"`
	PassedLabs    []lessonRef    `json:"passed_labs"`
	XP            int            `json:"xp"`
	Level         learning.Level `json:"level"`
	NextLevelAt   int            `json:"next_level_at_xp,omitempty"`
	Streak        int            `json:"streak_days"`
	FinishedToday bool           `json:"session_finished_today"`
	Weak          []concept      `json:"weak_concepts"`
}

func progress(_ context.Context, c *call, _ none) (progressOut, error) {
	out := progressOut{
		Finished: []lessonRef{}, Known: []lessonRef{}, PassedLabs: []lessonRef{}, Published: len(c.bundle.Lessons),
		XP: c.XP, Level: c.Level, NextLevelAt: c.NextLevelAt,
		Streak: c.Streak, FinishedToday: c.FinishedToday, Weak: c.concepts(c.Weak),
	}
	for _, l := range c.bundle.Lessons {
		if c.Done[l.ID] {
			out.Finished = append(out.Finished, lessonRef{l.ID, l.Title})
		} else if c.Known[l.ID] {
			out.Known = append(out.Known, lessonRef{l.ID, l.Title})
		}
	}
	for _, l := range c.bundle.Labs {
		if c.PassedLabs[l.ID] {
			out.PassedLabs = append(out.PassedLabs, lessonRef{l.ID, l.Title})
		}
	}
	return out, nil
}

type historyIn struct {
	Concept   string `json:"concept,omitempty" jsonschema:"only answers about this concept id"`
	WrongOnly bool   `json:"wrong_only,omitempty" jsonschema:"only wrong answers"`
}

type historyOut struct {
	Answers []answerOut `json:"answers"`
}

type answerOut struct {
	Day         string   `json:"day"`
	Lesson      string   `json:"lesson_id"`
	Concepts    []string `json:"concepts"`
	Question    string   `json:"question"`
	Answer      string   `json:"learner_answer"`
	Correct     bool     `json:"correct"`
	Right       string   `json:"correct_answer"`
	Explanation string   `json:"explanation"`
	Changed     bool     `json:"content_changed,omitempty" jsonschema:"the lessons were updated after this answer, so the texts may not match it"`
}

func quizHistory(_ context.Context, c *call, in historyIn) (historyOut, error) {
	if in.Concept != "" {
		if err := c.known(in.Concept); err != nil {
			return historyOut{}, err
		}
	}
	out := historyOut{Answers: []answerOut{}}
	for _, a := range slices.Backward(c.Answers) {
		if in.WrongOnly && a.Correct || in.Concept != "" && !slices.Contains(a.Concepts, in.Concept) {
			continue
		}
		l, _ := c.bundle.Lesson(a.LessonID)
		i := slices.IndexFunc(l.Questions, func(q content.Question) bool { return q.ID == a.QuestionID })
		if i < 0 {
			continue // The question is gone.
		}
		q := l.Questions[i]
		out.Answers = append(out.Answers, answerOut{
			Day: a.Day, Lesson: a.LessonID, Concepts: a.Concepts, Question: q.Prompt,
			Answer: q.AnswerText(a.Answer), Correct: a.Correct, Right: q.AnswerText(q.Answer),
			Explanation: q.Explanation, Changed: a.ContentVersion != c.bundle.Version,
		})
		if len(out.Answers) == maxAnswers {
			break
		}
	}
	return out, nil
}

type reviewsOut struct {
	Cards []cardOut `json:"cards"`
}

type cardOut struct {
	Concept concept `json:"concept"`
	Front   string  `json:"front"`
	Back    string  `json:"back"`
}

func dueReviews(_ context.Context, c *call, _ none) (reviewsOut, error) {
	out := reviewsOut{Cards: []cardOut{}}
	for _, card := range c.DueCards(c.bundle, c.now) {
		out.Cards = append(out.Cards, cardOut{concept{card.Concept, c.bundle.TermName(card.Concept)}, card.Front, card.Back})
	}
	return out, nil
}

type profileOut struct {
	BestLearning string    `json:"learns_best"`
	Repels       string    `json:"puts_off"`
	Feedback     string    `json:"feedback"`
	WorkStyle    string    `json:"work_style"`
	BestTime     string    `json:"best_time"`
	Weak         []concept `json:"weak_concepts"`
}

func profile(_ context.Context, c *call, _ none) (profileOut, error) {
	p := c.Profile
	return profileOut{p["best_learning"], p["repels"], p["feedback"], p["work_style"], p["best_time"], c.concepts(c.Weak)}, nil
}

type savedOut struct {
	Saved bool `json:"saved" jsonschema:"false if the same note already existed"`
}

type cardIn struct {
	Front   string `json:"front" jsonschema:"the question, up to 300 characters"`
	Back    string `json:"back" jsonschema:"the answer, up to 800 characters"`
	Concept string `json:"concept" jsonschema:"concept id from get_lesson"`
	Note    string `json:"source_note,omitempty" jsonschema:"where the fact comes from, up to 300 characters"`
}

func addFlashcard(ctx context.Context, c *call, in cardIn) (savedOut, error) {
	if err := c.check(field{"front", &in.Front, 300, true}, field{"back", &in.Back, 800, true}, field{"source_note", &in.Note, 300, false}); err != nil {
		return savedOut{}, err
	}
	if err := c.known(in.Concept); err != nil {
		return savedOut{}, err
	}
	key := strings.ToLower(in.Front)
	saved, err := c.write(ctx, "card_created", key, map[string]string{
		"cardId": "claude:" + noteID("card", key), "concept": in.Concept,
		"front": in.Front, "back": in.Back, "note": in.Note,
	})
	return savedOut{saved}, err
}

type weakIn struct {
	Concept string `json:"concept" jsonschema:"concept id from get_lesson"`
	Reason  string `json:"reason" jsonschema:"what exactly the learner confuses, up to 500 characters"`
}

func markWeak(ctx context.Context, c *call, in weakIn) (savedOut, error) {
	if err := c.check(field{"reason", &in.Reason, 500, true}); err != nil {
		return savedOut{}, err
	}
	if err := c.known(in.Concept); err != nil {
		return savedOut{}, err
	}
	// A concept can become weak again after the learner has recovered.
	saved, err := c.write(ctx, "weak_concept_marked", c.today()+in.Concept,
		map[string]string{"concept": in.Concept, "reason": in.Reason})
	return savedOut{saved}, err
}

type questionIn struct {
	Question string   `json:"question" jsonschema:"the learner's question, up to 500 characters"`
	Answer   string   `json:"summary_answer" jsonschema:"a short answer, up to 1500 characters"`
	Concepts []string `json:"concepts" jsonschema:"concept ids from get_lesson, up to 5"`
}

func logQuestion(ctx context.Context, c *call, in questionIn) (savedOut, error) {
	if err := c.check(field{"question", &in.Question, 500, true}, field{"summary_answer", &in.Answer, 1500, true}); err != nil {
		return savedOut{}, err
	}
	if len(in.Concepts) > 5 {
		return savedOut{}, inputError("at most 5 concepts")
	}
	for _, id := range in.Concepts {
		if err := c.known(id); err != nil {
			return savedOut{}, err
		}
	}
	saved, err := c.write(ctx, "question_logged", strings.ToLower(in.Question),
		map[string]any{"question": in.Question, "answer": in.Answer, "concepts": append([]string{}, in.Concepts...)})
	return savedOut{saved}, err
}

type field struct {
	name     string
	value    *string
	max      int
	required bool
}

// check trims the fields and tells Claude which one is wrong.
func (c *call) check(fields ...field) error {
	for _, f := range fields {
		*f.value = strings.TrimSpace(*f.value)
		if f.required && *f.value == "" {
			return inputError(f.name + " is empty")
		}
		if n := utf8.RuneCountInString(*f.value); n > f.max {
			return inputError(fmt.Sprintf("%s has %d characters, the limit is %d", f.name, n, f.max))
		}
	}
	return nil
}

// known rejects made-up concepts: nothing in the app would ever ask about them.
func (c *call) known(id string) error {
	ids := map[string]bool{}
	for _, t := range c.bundle.Glossary {
		ids[t.ID] = true
	}
	for _, l := range c.bundle.Lessons {
		for _, x := range l.Concepts {
			ids[x] = true
		}
	}
	if ids[id] {
		return nil
	}
	all := make([]string, 0, len(ids))
	for x := range ids {
		all = append(all, x)
	}
	slices.Sort(all)
	return inputError(fmt.Sprintf("unknown concept %q. Concepts: %s", id, strings.Join(all, ", ")))
}
