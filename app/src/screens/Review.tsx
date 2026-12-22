import { useState } from 'react';
import { type Grade, Rating } from 'ts-fsrs';
import { dueCards, SESSION_CARDS } from '../core/cards';
import { plural } from '../core/session';
import { removeCard, reviewCard } from '../core/store';
import { useApp } from '../ui/context';

const GRADES: { rating: Grade; label: string }[] = [
  { rating: Rating.Again, label: 'Не згадав' },
  { rating: Rating.Hard, label: 'Важко' },
  { rating: Rating.Good, label: 'Добре' },
  { rating: Rating.Easy, label: 'Легко' },
];

export function Review() {
  const { bundle, cards, termName } = useApp();
  // Fixed at the start: a reviewed card leaves the due list, and the queue must not shift.
  const [queue] = useState(() => dueCards(cards, new Date()).slice(0, SESSION_CARDS));
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(false);
  const card = queue[index];
  const next = () => {
    setShown(false);
    setIndex(index + 1);
  };

  if (!card) {
    return (
      <main className="center">
        <h1>{queue.length ? 'Готово' : 'Карток на сьогодні немає'}</h1>
        {queue.length > 0 && (
          <p>Повторено: {plural(queue.length, 'картка', 'картки', 'карток')}.</p>
        )}
        <a className="btn primary wide" href="#/">
          На головну
        </a>
      </main>
    );
  }

  return (
    <main>
      <nav className="lesson-bar">
        <a className="btn ghost" href="#/" aria-label="На головну">
          ←
        </a>
        <progress value={index} max={queue.length} aria-label="Поступ повторення" />
        <span className="muted small">
          {index + 1} з {queue.length}
        </span>
      </nav>
      <section className="card flash">
        <span className="tag">{termName(card.concept)}</span>
        <h1 className="prompt">{card.front}</h1>
        {shown && <p className="back">{card.back}</p>}
      </section>
      {shown ? (
        <div className="grades">
          {GRADES.map((g) => (
            <button
              key={g.rating}
              type="button"
              className="btn"
              onClick={() => void reviewCard(card, g.rating, bundle).then(next)}
            >
              {g.label}
            </button>
          ))}
        </div>
      ) : (
        <>
          <p className="muted">Спершу дайте відповідь вголос або подумки.</p>
          <button type="button" className="btn primary wide" onClick={() => setShown(true)}>
            Показати відповідь
          </button>
        </>
      )}
      {card.source === 'claude' && (
        <p className="muted small">
          Картку додав Claude.{' '}
          <button
            type="button"
            className="btn ghost"
            onClick={() => void removeCard(card, bundle).then(next)}
          >
            Прибрати
          </button>
        </p>
      )}
    </main>
  );
}
