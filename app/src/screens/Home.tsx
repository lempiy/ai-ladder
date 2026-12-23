import { dueCards, SESSION_CARDS } from '../core/cards';
import { lessonState, nextLesson, plural } from '../core/session';
import { useApp } from '../ui/context';
import { InstallCard } from '../ui/InstallCard';
import { ReminderCard } from '../ui/ReminderSection';

const STATE_LABEL = {
  done: 'пройдено',
  next: 'далі',
  available: 'доступний',
  planned: 'готується',
};

export function Home() {
  const { bundle, progress, cards } = useApp();
  const lesson = nextLesson(bundle, progress);
  const lab = bundle.labs.find((l) => progress.done.has(l.after) && !progress.passedLabs.has(l.id));
  const due = dueCards(cards, new Date()).length;
  const { level, xp, streak } = progress;
  const span = level.next ? level.next - level.from : 1;
  const days = plural(streak, 'день', 'дні', 'днів');

  return (
    <main className="home">
      <header className="stats">
        <div className={streak ? 'streak' : 'streak zero'}>
          <strong>{days}</strong>
          <span>серія</span>
        </div>
        <div className="level">
          <span>
            Рівень {level.number}: <strong>{level.title}</strong>
          </span>
          <progress
            value={xp - level.from}
            max={span}
            aria-label={`${xp} XP із ${level.next ?? xp}`}
          />
          <span className="muted small">
            {xp} XP{level.next ? ` із ${level.next}` : ''}
          </span>
        </div>
      </header>

      <section className="card session">
        <span className="muted">
          {progress.finishedToday ? 'Сесію на сьогодні пройдено' : 'Сьогодні, ~15 хв'}
        </span>
        {lesson ? (
          <>
            <h1>{lesson.title}</h1>
            <p className="muted">
              Урок → тест → {due ? plural(due, 'картка', 'картки', 'карток') : 'повторення'}
            </p>
            <a className="btn primary wide" href={`#/lesson/${lesson.id}`}>
              {progress.finishedToday ? 'Ще один урок' : 'Почати'}
            </a>
          </>
        ) : (
          <>
            <h1>Усі доступні уроки пройдено</h1>
            <p className="muted">Нові з’являться після оновлення. Повторення лишаються щодня.</p>
          </>
        )}
      </section>

      {lab && (
        <section className="card" aria-labelledby="lab-title">
          <h2 id="lab-title">Лабораторна: {lab.title}</h2>
          <p>
            {lab.hours} год, {lab.xp} XP. Ви вже знаєте все, що для неї потрібно.
          </p>
          <a className="btn" href={`#/lab/${lab.id}`}>
            Відкрити
          </a>
        </section>
      )}

      <section className="card reviews" aria-labelledby="reviews-title">
        <h2 id="reviews-title">Повторення</h2>
        {due ? (
          <>
            <p>
              {plural(due, 'картка чекає', 'картки чекають', 'карток чекають')}
              {due > SESSION_CARDS && `, за раз — ${SESSION_CARDS}`}
            </p>
            <a className="btn" href="#/review">
              Повторити
            </a>
          </>
        ) : (
          <p className="muted">На сьогодні карток немає.</p>
        )}
      </section>

      <ReminderCard />
      <InstallCard />

      <section className="map" aria-labelledby="map-title">
        <h2 id="map-title">Мапа навичок</h2>
        <ol className="phases">
          {bundle.roadmap.phases.map((p) => (
            <li key={p.id}>
              <details open={p.modules.length > 0}>
                <summary>
                  <strong>
                    {p.id}. {p.title}
                  </strong>
                  <span className="muted small"> тижні {p.weeks}</span>
                </summary>
                <p className="muted small">{p.goal}</p>
                {p.modules.map((m) => (
                  <div key={m.id}>
                    <h3>{m.title}</h3>
                    <ul className="lessons">
                      {m.lessons.map((l) => {
                        const state = lessonState(l.id, bundle, progress);
                        const label = <span className="tag">{STATE_LABEL[state]}</span>;
                        return (
                          <li key={l.id} className={state}>
                            {state === 'planned' ? (
                              <span className="lesson-row">
                                {l.title} {label}
                              </span>
                            ) : (
                              <a className="lesson-row" href={`#/lesson/${l.id}`}>
                                {l.title} {label}
                              </a>
                            )}
                          </li>
                        );
                      })}
                      {bundle.labs
                        .filter((lab) => m.lessons.some((l) => l.id === lab.after))
                        .map((lab) => (
                          <li key={lab.id}>
                            <a className="lesson-row" href={`#/lab/${lab.id}`}>
                              Лабораторна: {lab.title}{' '}
                              <span className="tag">
                                {progress.passedLabs.has(lab.id) ? 'зараховано' : `${lab.xp} XP`}
                              </span>
                            </a>
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
              </details>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
