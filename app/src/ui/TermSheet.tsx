import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef } from 'react';
import { addTermCard, db } from '../core/store';
import { askClaude, termQuestion } from './claude';
import { findTerm, useApp } from './context';

const WIDTH = 340;

/** Bottom sheet on a phone; next to the term on a wide screen. */
export function TermSheet({
  id,
  anchor,
  onClose,
}: {
  id: string;
  anchor?: DOMRect;
  onClose: () => void;
}) {
  const { bundle } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const term = findTerm(bundle, id);
  const saved = useLiveQuery(() => db.cards.get(`term:${id}`), [id]);

  useEffect(() => ref.current?.showModal(), []);

  if (!term) return null;
  const lesson = bundle.roadmap.phases
    .flatMap((p) => p.modules.flatMap((m) => m.lessons))
    .find((l) => l.id === term.first_lesson);
  const style = anchor && {
    '--x': `${Math.max(16, Math.min(anchor.left, window.innerWidth - WIDTH - 16))}px`,
    '--y': `${Math.max(16, Math.min(anchor.bottom + 8, window.innerHeight - 320))}px`,
  };

  return (
    <dialog
      ref={ref}
      className={anchor ? 'sheet anchored' : 'sheet'}
      style={style as React.CSSProperties}
      aria-labelledby="term-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className="sheet-body">
        <h2 id="term-title">{term.term}</h2>
        <p className="muted" lang="en">
          {term.en}
        </p>
        <p>{term.short}</p>
        {lesson && <p className="muted small">Вперше: {lesson.title}</p>}
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={Boolean(saved)}
            onClick={() => void addTermCard(term, bundle)}
          >
            {saved ? 'Уже в картках' : 'У картки'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => askClaude(termQuestion(term.term, lesson?.title))}
          >
            Запитати Claude
          </button>
        </div>
        <button type="button" className="btn ghost" onClick={() => ref.current?.close()}>
          Закрити
        </button>
      </div>
    </dialog>
  );
}
