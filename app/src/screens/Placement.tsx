import type { Placement as PlacementTest } from '@ai-ladder/tools/bundle';
import { useState } from 'react';
import type { Answer, PlacementResult } from '../core/events';
import { knownLessons, placementQuestions } from '../core/placement';
import { isCorrect } from '../core/quiz';
import { plural } from '../core/session';
import { completePlacement } from '../core/store';
import { useApp } from '../ui/context';
import { navigate } from '../ui/router';
import { QuestionView } from './Quiz';

export function Placement({ test }: { test: PlacementTest }) {
  const { bundle, progress } = useApp();
  // Fixed at the start: a sync in the middle must not change the test.
  const [asked] = useState(() => placementQuestions(test, progress));
  const [answers, setAnswers] = useState<PlacementResult['answers']>([]);
  const [kept, setKept] = useState<string[]>([]);
  const item = asked[answers.length];

  if (item) {
    const { question } = item;
    const save = (answer: Answer | null) =>
      setAnswers([
        ...answers,
        {
          questionId: question.id,
          answer,
          correct: answer !== null && isCorrect(question, answer),
        },
      ]);
    return (
      <main>
        <nav className="lesson-bar">
          <a className="btn ghost" href="#/" aria-label="На головну">
            ←
          </a>
          <progress value={answers.length} max={asked.length} aria-label="Поступ тесту" />
          <span className="muted small">
            {answers.length + 1} з {asked.length}
          </span>
        </nav>
        {!answers.length && (
          <p className="muted">
            Не вгадуйте: «Не знаю» — чесна відповідь, і тоді урок лишиться в плані. Розбір буде
            наприкінці.
          </p>
        )}
        <QuestionView
          key={question.id}
          question={question}
          onSubmit={save}
          onSkip={() => save(null)}
        />
      </main>
    );
  }

  const right = new Set(answers.filter((a) => a.correct).map((a) => a.questionId));
  const passed = knownLessons(asked, right, progress);
  const known = bundle.lessons.map((l) => l.id).filter((id) => passed.includes(id));
  const skip = known.filter((id) => !kept.includes(id));
  const title = (id: string) => bundle.lessons.find((l) => l.id === id)?.title ?? id;

  return (
    <main>
      <h1>
        {right.size} з {asked.length}
      </h1>
      {known.length ? (
        <fieldset className="known">
          <legend>Ці уроки можна пропустити. Лишаться тільки картки для повторення.</legend>
          {known.map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={!kept.includes(id)}
                onChange={(e) =>
                  setKept(e.target.checked ? kept.filter((k) => k !== id) : [...kept, id])
                }
              />
              {title(id)}
            </label>
          ))}
          <p className="muted small">
            Зніміть позначку, якщо хочете пройти урок. Пропущений теж можна відкрити будь-коли.
          </p>
        </fieldset>
      ) : (
        <p>Почнемо з першого уроку. Помилки тут ні на що не впливають: теми ще попереду.</p>
      )}
      <details>
        <summary>Розбір відповідей</summary>
        {asked.map(({ question: q, lessons }) => (
          <div key={q.id} className={`verdict ${right.has(q.id) ? 'right' : 'wrong'}`}>
            <strong>
              {right.has(q.id) ? '✓' : '✗'} {q.prompt}
            </strong>
            <p>{q.explanation}</p>
            <p className="muted small">{lessons.map(title).join('; ')}</p>
          </div>
        ))}
      </details>
      <button
        type="button"
        className="btn primary wide"
        onClick={() =>
          void completePlacement({ phase: test.phase, answers, known: skip }, bundle).then(() =>
            navigate('/'),
          )
        }
      >
        Зберегти план
      </button>
    </main>
  );
}

const DISMISSED = 'placement-dismissed';

/** On Home before the first lessons of a phase. The map keeps a link after a refusal. */
export function PlacementCard({ test }: { test: PlacementTest }) {
  const { progress } = useApp();
  const key = `${DISMISSED}-${test.phase}`;
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(key) !== null);
  if (dismissed) return null;
  const count = placementQuestions(test, progress).length;
  return (
    <section className="card" aria-labelledby="placement-title">
      <h2 id="placement-title">Що ви вже знаєте?</h2>
      <p>
        Вступний тест етапу {test.phase}: {plural(count, 'питання', 'питання', 'питань')}, до 15
        хвилин. Відомі уроки стиснуться до повторення.
      </p>
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() => {
            localStorage.setItem(key, '1');
            setDismissed(true);
          }}
        >
          Пропустити
        </button>
        <a className="btn primary" href={`#/placement/${test.phase}`}>
          Пройти тест
        </a>
      </div>
    </section>
  );
}
