import type { BundleLesson } from '@ai-ladder/tools/bundle';
import { useLayoutEffect, useRef, useState } from 'react';
import { completeLesson } from '../core/store';
import { Interactive } from '../interactives';
import { askClaude, otherAnalogy } from '../ui/claude';
import { useApp } from '../ui/context';
import { navigate } from '../ui/router';

type View = 'main' | 'plain';

export function Lesson({ lesson }: { lesson: BundleLesson }) {
  const { bundle, openTerm } = useApp();
  const [view, setView] = useState<View>('main');
  const scroll = useRef<Record<View, number>>({ main: 0, plain: 0 });
  const article = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    window.scrollTo(0, scroll.current[view]);
  }, [view]);

  const show = (next: View) => {
    scroll.current[view] = window.scrollY;
    setView(next);
  };

  return (
    <main>
      <nav className="lesson-bar">
        <a className="btn ghost" href="#/" aria-label="На головну">
          ←
        </a>
        <div className="switch" role="group" aria-label="Версія пояснення">
          <button type="button" aria-pressed={view === 'main'} onClick={() => show('main')}>
            Урок
          </button>
          <button type="button" aria-pressed={view === 'plain'} onClick={() => show('plain')}>
            Простими словами
          </button>
        </div>
      </nav>
      <h1>{lesson.title}</h1>
      {lesson.status === 'draft' && <p className="tag">чернетка</p>}
      {/* The HTML comes from our own Markdown; the build drops raw HTML. */}
      <article
        ref={article}
        className="prose"
        onClick={(e) => {
          const term = (e.target as HTMLElement).closest<HTMLElement>('[data-term]');
          if (term?.dataset.term) openTerm(term.dataset.term, term.getBoundingClientRect());
        }}
        dangerouslySetInnerHTML={{ __html: lesson.html[view] }}
      />
      {view === 'main' && (
        <>
          <Interactive id={lesson.explainer} />
          <Interactive id={lesson.interactive} />
        </>
      )}
      {view === 'plain' ? (
        <button
          type="button"
          className="btn wide"
          onClick={() => askClaude(otherAnalogy(lesson.title, article.current?.innerText ?? ''))}
        >
          Інша аналогія від Claude
        </button>
      ) : (
        <details className="sources">
          <summary>Джерела</summary>
          <ul>
            {lesson.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      <button
        type="button"
        className="btn primary wide"
        onClick={() =>
          void completeLesson(lesson, bundle).then(() => navigate(`/quiz/${lesson.id}`))
        }
      >
        До тесту
      </button>
    </main>
  );
}
