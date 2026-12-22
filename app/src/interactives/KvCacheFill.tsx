import { useState } from 'react';
import { type Block, layout, STEPS } from './kvCacheSteps';

const LEGEND: [Block, string][] = [
  ['weights', 'Ваги'],
  ['A', 'A'],
  ['B', 'B'],
  ['C', 'C'],
  ['free', 'Вільно'],
];

export function KvCacheFill() {
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  if (!step) return null;

  return (
    <section className="card interactive" aria-labelledby="kv-title">
      <h2 id="kv-title">Як заповнюється пам&apos;ять</h2>
      <div className="blocks" aria-hidden="true">
        {layout(step).map((block, i) => (
          <span key={i} className={`fill ${block}`} />
        ))}
      </div>
      <ul className="legend">
        {LEGEND.map(([block, label]) => (
          <li key={block}>
            <i className={`fill ${block}`} />
            {label}
          </li>
        ))}
        {step.queued && <li className="tag">У черзі: {step.queued}</li>}
      </ul>
      <div className="caption" aria-live="polite">
        <strong>
          {index + 1} з {STEPS.length}. {step.title}
        </strong>
        <p>{step.caption}</p>
      </div>
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          Назад
        </button>
        <button
          type="button"
          className="btn"
          disabled={index === STEPS.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          Вперед
        </button>
      </div>
    </section>
  );
}
