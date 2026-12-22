import { useState } from 'react';
import { MIXES, type Mode, simulate } from './batching';
import { Choice } from './Choice';

const NAMES: Record<Mode, string> = { static: 'Static', continuous: 'Continuous' };
const number = (value: number) => value.toLocaleString('uk', { maximumFractionDigits: 1 });

export function BatchingSimulator() {
  const [slots, setSlots] = useState<number>(4);
  const [mix, setMix] = useState<keyof typeof MIXES>('mixed');
  const results = (['static', 'continuous'] as const).map((mode) => ({
    mode,
    ...simulate(MIXES[mix], slots, mode),
  }));
  const longest = Math.max(...results.map((r) => r.steps));

  return (
    <section className="card interactive" aria-labelledby="batching-title">
      <h2 id="batching-title">Та сама черга, два способи</h2>
      <p>12 запитів чекають на старті. Кожен рядок — місце на GPU, кожна смуга — один запит.</p>
      <Choice
        label="Місць у групі"
        value={slots}
        onChange={setSlots}
        options={[2, 4, 8].map((s) => ({ value: s, label: String(s) }))}
      />
      <Choice
        label="Довжина відповідей"
        value={mix}
        onChange={setMix}
        options={[
          { value: 'mixed', label: 'Різна' },
          { value: 'equal', label: 'Однакова' },
        ]}
      />
      {results.map((r) => (
        <figure key={r.mode} className="timeline">
          <figcaption>
            <strong>{NAMES[r.mode]}</strong>, кроків: {r.steps}
          </figcaption>
          <div aria-hidden="true">
            {Array.from({ length: slots }, (_, slot) => (
              <div key={slot} className="slot">
                {r.runs
                  .filter((run) => run.slot === slot)
                  .map((run) => (
                    <span
                      key={run.id}
                      className={`fill r${run.id % 3}`}
                      style={{
                        left: `${(run.start / longest) * 100}%`,
                        width: `${(run.length / longest) * 100}%`,
                      }}
                    />
                  ))}
              </div>
            ))}
          </div>
          <ul className="legend">
            <li>Throughput, токенів за крок: {number(r.throughput)}</li>
            <li>Місця зайняті: {Math.round(r.utilization * 100)}%</li>
            <li>Середнє чекання, кроків: {number(r.averageWait)}</li>
          </ul>
        </figure>
      ))}
      <p className="small muted">
        Спрощення: крок завжди однаковий. Насправді що більша група, то довший крок, тому вісім
        місць не завжди кращі за чотири.
      </p>
    </section>
  );
}
