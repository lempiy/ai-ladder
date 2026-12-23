import type { BundleLesson, Question } from '@ai-ladder/tools/bundle';
import { useState } from 'react';
import type { Answer } from '../core/events';
import { computeProgress, XP } from '../core/progress';
import { localDay } from '../core/day';
import { extraQuestion, isCorrect, parseNumber, pickQuestions, shuffled } from '../core/quiz';
import { addTermCard, db, record } from '../core/store';
import { findTerm, useApp } from '../ui/context';

export function Quiz({ lesson }: { lesson: BundleLesson }) {
  const { bundle, progress } = useApp();
  // Fixed at the start: progress changes with every answer and must not reshuffle the test.
  const [questions, setQuestions] = useState(() =>
    pickQuestions(lesson.questions, progress.perfectRun),
  );
  const [index, setIndex] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [finished, setFinished] = useState(false);
  const question = questions[index];

  async function submit(q: Question, answer: Answer) {
    const ok = isCorrect(q, answer);
    if (ok) setCorrect((n) => n + 1);
    await record(
      {
        type: 'quiz_answered',
        payload: {
          lessonId: lesson.id,
          questionId: q.id,
          answer,
          correct: ok,
          concepts: q.concepts,
        },
      },
      bundle.version,
    );
  }

  async function next() {
    if (index + 1 < questions.length) return setIndex(index + 1);
    // Read the log itself: the live query may not have caught up with the last answer.
    const { weak } = computeProgress(await db.events.toArray(), localDay(new Date()));
    const failed = new Set(lesson.concepts.filter((c) => weak.has(c)));
    for (const c of failed) {
      const term = findTerm(bundle, c);
      if (term) await addTermCard(term, bundle);
    }
    const extra = questions.length === 5 && extraQuestion(lesson.questions, questions, failed);
    if (extra) {
      setQuestions([...questions, extra]);
      return setIndex(index + 1);
    }
    await record(
      {
        type: 'quiz_completed',
        payload: { lessonId: lesson.id, correct, total: questions.length },
      },
      bundle.version,
    );
    setFinished(true);
  }

  if (finished || !question) {
    return (
      <main className="center">
        <h1>
          {correct} з {questions.length}
        </h1>
        <p>
          {correct === questions.length
            ? 'Усе правильно.'
            : 'Помилки повернуться в повтореннях і наступних тестах.'}
        </p>
        <a className="btn primary wide" href="#/review">
          До повторення
        </a>
        <a className="btn ghost wide" href="#/">
          На головну
        </a>
      </main>
    );
  }

  return (
    <main>
      <nav className="lesson-bar">
        <a className="btn ghost" href={`#/lesson/${lesson.id}`} aria-label="Назад до уроку">
          ←
        </a>
        <progress value={index} max={questions.length} aria-label="Поступ тесту" />
        <span className="muted small">
          {index + 1} з {questions.length}
        </span>
      </nav>
      {index >= 5 && <p className="tag">додаткове питання: тут були помилки</p>}
      <QuestionView
        key={question.id}
        question={question}
        onSubmit={(a) => submit(question, a)}
        onNext={() => void next()}
      />
    </main>
  );
}

const HINT = {
  single: 'Одна відповідь',
  scenario: 'Одна відповідь',
  multi: 'Кілька відповідей',
  order: 'Натискайте в правильному порядку',
  numeric: 'Введіть число',
};

export function QuestionView({
  question: q,
  onSubmit,
  onNext,
  onSkip,
}: {
  question: Question;
  onSubmit: (answer: Answer) => Promise<void> | void;
  onNext?: () => void;
  /** Makes it a placement question: it can be skipped, and the answer is not graded on the spot. */
  onSkip?: () => void;
}) {
  const options = q.type === 'numeric' ? [] : q.options;
  const [order] = useState(() => shuffled(options.length));
  const [picked, setPicked] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);

  const number = parseNumber(text);
  const answer: Answer | undefined =
    q.type === 'numeric'
      ? number
      : q.type === 'single' || q.type === 'scenario'
        ? picked[0]
        : q.type === 'order' && picked.length < options.length
          ? undefined
          : picked.length
            ? picked
            : undefined;
  const ok = checked && answer !== undefined && isCorrect(q, answer);
  const right = q.type === 'numeric' ? [] : Array.isArray(q.answer) ? q.answer : [q.answer];

  function toggle(i: number) {
    if (q.type === 'single' || q.type === 'scenario') setPicked([i]);
    else setPicked(picked.includes(i) ? picked.filter((p) => p !== i) : [...picked, i]);
  }

  function optionClass(i: number) {
    if (!checked) return picked.includes(i) ? 'option picked' : 'option';
    if (q.type === 'order')
      return picked.indexOf(i) === right.indexOf(i) ? 'option right' : 'option wrong';
    if (right.includes(i)) return 'option right';
    return picked.includes(i) ? 'option wrong' : 'option';
  }

  function mark(i: number) {
    if (q.type === 'order') return checked ? right.indexOf(i) + 1 : picked.indexOf(i) + 1 || '';
    if (checked) return right.includes(i) ? '✓' : picked.includes(i) ? '✕' : '';
    return picked.includes(i) ? '●' : '';
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (checked) return onNext?.();
        if (answer === undefined) return;
        if (onSkip) return void onSubmit(answer);
        setChecked(true);
        void onSubmit(answer);
      }}
    >
      <h1 className="prompt">{q.prompt}</h1>
      <p className="muted small">{HINT[q.type]}</p>
      {q.type === 'numeric' ? (
        <label className="field">
          <span>Відповідь{q.unit ? `, ${q.unit}` : ''}</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            value={text}
            readOnly={checked}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      ) : (
        <div className="options">
          {order.map((i) => (
            <button
              key={i}
              type="button"
              className={optionClass(i)}
              aria-pressed={picked.includes(i)}
              disabled={checked}
              onClick={() => toggle(i)}
            >
              <span className="mark" aria-hidden="true">
                {mark(i)}
              </span>
              {options[i]}
            </button>
          ))}
        </div>
      )}
      <div aria-live="polite">
        {checked && (
          <div className={ok ? 'verdict right' : 'verdict wrong'}>
            <strong>
              {ok ? 'Правильно' : 'Неправильно'}
              {ok && !q.reserve && <span className="small"> · до +{XP.correctAnswer} XP</span>}
            </strong>
            {q.type === 'numeric' && !ok && (
              <p>
                Відповідь: {q.answer.toLocaleString('uk')} {q.unit}
              </p>
            )}
            <p>{q.explanation}</p>
          </div>
        )}
      </div>
      <button type="submit" className="btn primary wide" disabled={answer === undefined}>
        {checked || onSkip ? 'Далі' : 'Перевірити'}
      </button>
      {onSkip && (
        <button type="button" className="btn ghost wide" onClick={onSkip}>
          Не знаю
        </button>
      )}
    </form>
  );
}
