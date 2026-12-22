import { useState } from 'react';
import { Choice } from './Choice';
import {
  gpuMemory,
  GPU_SIZES_GB,
  MODEL,
  type Precision,
  RESERVED,
  WEIGHT_BYTES,
} from './gpuMemory';

const gb = (value: number) =>
  `${value.toLocaleString('uk', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ГБ`;

export function GpuMemoryCalculator() {
  const [gpuGb, setGpu] = useState<number>(80);
  const [precision, setPrecision] = useState<Precision>('FP16');
  const [context, setContext] = useState<number>(MODEL.maxContext);
  const [requests, setRequests] = useState(20);
  const m = gpuMemory({ gpuGb, precision, context, requests });
  // When it does not fit, the bar shows what was asked for, scaled to stay inside the frame.
  const scale = 100 / Math.max(gpuGb, m.weights + m.reserved + m.kv);
  const parts = [
    { key: 'weights', label: 'Ваги', value: m.weights },
    { key: 'kv', label: 'KV-кеш', value: m.kv },
    { key: 'reserved', label: 'Службове', value: m.reserved },
  ];

  return (
    <section className="card interactive" aria-labelledby="gpu-title">
      <h2 id="gpu-title">Скільки запитів уміститься?</h2>
      <Choice
        label="Карта"
        value={gpuGb}
        onChange={setGpu}
        options={GPU_SIZES_GB.map((g) => ({ value: g, label: `${g} ГБ` }))}
      />
      <Choice
        label="Точність ваг"
        value={precision}
        onChange={setPrecision}
        options={(Object.keys(WEIGHT_BYTES) as Precision[]).map((p) => ({ value: p, label: p }))}
      />
      <Choice
        label="Контекст одного запиту, токенів"
        value={context}
        onChange={setContext}
        options={[1024, 2048, 4096, 8192].map((c) => ({
          value: c,
          label: c.toLocaleString('uk'),
        }))}
      />
      <label className="slider">
        <span>
          Одночасних запитів: <strong>{requests}</strong>
        </span>
        <input
          type="range"
          min={1}
          max={200}
          value={requests}
          onChange={(e) => setRequests(Number(e.target.value))}
        />
      </label>
      <div className={m.fits ? 'bar' : 'bar over'} aria-hidden="true">
        {parts.map((p) => (
          <span key={p.key} className={`fill ${p.key}`} style={{ width: `${p.value * scale}%` }} />
        ))}
      </div>
      <ul className="legend">
        {parts.map((p) => (
          <li key={p.key}>
            <i className={`fill ${p.key}`} />
            {p.label}: {gb(p.value)}
          </li>
        ))}
      </ul>
      <p className={m.fits ? 'verdict right' : 'verdict wrong'} role="status">
        <strong>{m.fits ? 'Влізе.' : 'Не влізе.'}</strong>{' '}
        {m.fits ? `Вільно ${gb(m.free)}.` : `Бракує ${gb(-m.free)}.`} Максимум запитів:{' '}
        {m.maxRequests}.
      </p>
      <p className="small muted">
        {MODEL.name}, KV-кеш у FP16. На службові потреби закладено {RESERVED * 100}% карти: це
        спрощення, на практиці частка інша.
      </p>
    </section>
  );
}
