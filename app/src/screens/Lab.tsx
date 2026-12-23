import type { BundleLab } from '@ai-ladder/tools/bundle';
import { lessonsLeft, plural } from '../core/session';
import { inOrder, type LabReview } from '../core/events';
import { askClaude, labReviewRequest } from '../ui/claude';
import { useApp } from '../ui/context';
import { Prose, Sources } from '../ui/Prose';
import { LAB_KIND } from './Home';

export function Lab({ lab }: { lab: BundleLab }) {
  const { bundle, events, progress } = useApp();
  const boss = lab.kind === 'boss';
  const left = boss ? lessonsLeft(lab, bundle, progress) : 0;
  const passed = progress.passedLabs.has(lab.id);
  const [latest, ...earlier] = inOrder(events)
    .flatMap((e) =>
      e.type === 'lab_reviewed' && e.payload.labId === lab.id
        ? [{ ...e.payload, id: e.id, day: e.localDay }]
        : [],
    )
    .reverse();

  return (
    <main>
      <nav className="lesson-bar">
        <a className="btn ghost" href="#/" aria-label="На головну">
          ←
        </a>
        <span className="muted small">
          {LAB_KIND[lab.kind]}, {lab.hours} год, {lab.xp} XP
        </span>
      </nav>
      <h1>{lab.title}</h1>
      {lab.status === 'draft' && <p className="tag">чернетка</p>}
      {latest && (
        <section aria-label="Рецензія Claude">
          <Review lab={lab} review={latest} />
        </section>
      )}
      {earlier.length > 0 && (
        <details>
          <summary>Попередні рецензії</summary>
          {earlier.map((r) => (
            <Review key={r.id} lab={lab} review={r} />
          ))}
        </details>
      )}

      {left > 0 && (
        <p className="card">
          Здати можна після всіх уроків етапу: лишилося {plural(left, 'урок', 'уроки', 'уроків')}.
          Прочитати завдання варто вже зараз.
        </p>
      )}

      <Prose html={lab.html} />

      <h2>Що показати</h2>
      <ul>
        {lab.evidence.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      <h2>Критерії</h2>
      <p>
        {boss ? 'Проєкт' : 'Лабораторну'} зараховано, коли виконано всі. Без доказу критерій не
        зараховується.
      </p>
      <ul>
        {lab.rubric.map((r) => (
          <li key={r.id}>{r.criterion}</li>
        ))}
      </ul>

      {!passed && !left && (
        <section className="card" aria-labelledby="submit-title">
          <h2 id="submit-title">Здати на перевірку</h2>
          <p>
            Відкриється Claude з готовим запитом: додайте до нього свої докази. Рецензія з’явиться
            тут. Потрібне <a href="#/profile">підключення Claude</a>.
          </p>
          <button
            type="button"
            className="btn primary wide"
            onClick={() => askClaude(labReviewRequest(lab))}
          >
            Перевірити з Claude
          </button>
        </section>
      )}
      <Sources sources={lab.sources} />
    </main>
  );
}

function Review({ lab, review }: { lab: BundleLab; review: LabReview & { day: string } }) {
  const passed = review.verdict === 'passed';
  const criterion = (id: string) => lab.rubric.find((r) => r.id === id)?.criterion ?? id;
  return (
    <div className={`verdict ${passed ? 'right' : 'wrong'}`}>
      <strong>{passed ? `Зараховано, +${review.xp} XP` : 'Потрібно доопрацювати'}</strong>
      <span className="small">
        {' '}
        {new Date(review.day).toLocaleDateString('uk', { day: 'numeric', month: 'long' })}
      </span>
      <p className="multiline">{review.feedback}</p>
      <ul>
        {review.scores.map((s) => (
          <li key={s.criterion}>
            {s.met ? '✓ Виконано' : '✗ Бракує'}: {criterion(s.criterion)}. {s.comment}
          </li>
        ))}
      </ul>
      <blockquote className="small multiline">{review.quote}</blockquote>
    </div>
  );
}
