import { useEffect, useState } from 'react';
import { inOrder } from '../core/events';
import { plural } from '../core/session';
import { useApp } from './context';
import { useSync } from './sync';

interface Connection {
  id: string;
  clientId: string;
  createdAt: string;
}

const address = () => `${window.location.origin}/mcp`;

const clientName = ({ clientId }: Connection) =>
  clientId.includes('claude-code') ? 'Claude Code' : 'Claude';

async function call(path = '', init?: RequestInit) {
  const response = await fetch(`/api/connections${path}`, init);
  if (!response.ok) throw new Error(`connections: HTTP ${response.status}`);
  return response;
}

const list = async () =>
  ((await (await call()).json()) as { connections: Connection[] }).connections;

export function ClaudeSection() {
  const { state } = useSync();
  const signedIn = state === 'synced' || state === 'syncing';
  const [connections, setConnections] = useState<Connection[]>();
  const [problem, setProblem] = useState(false);
  const [copied, setCopied] = useState(false);

  const show = (found: Connection[]) => {
    setConnections(found);
    setProblem(false);
  };
  const fail = (error: unknown) => {
    console.warn('connections', error);
    setProblem(true);
  };
  // Every finished sync, so a new connection shows up when the learner comes back from Claude.
  useEffect(() => {
    if (state === 'synced') list().then(show, fail);
  }, [state]);

  const disconnect = (id: string) =>
    void call(`/${id}`, { method: 'DELETE' }).then(list).then(show, fail);

  return (
    <section className="card" aria-labelledby="claude-title">
      <h2 id="claude-title">Claude</h2>
      <p>
        Claude може бачити, що ви вчите й де помиляєтеся, пояснювати з урахуванням цього, додавати
        картки й перевіряти лабораторні. Змінювати серію, відповіді чи обирати XP він не може.
      </p>
      {!signedIn ? (
        <p className="muted">Щоб підключити його, потрібні вхід і зв’язок із сервером.</p>
      ) : (
        <>
          {connections?.map((c) => (
            <div key={c.id} className="connection">
              <span>
                {clientName(c)}, підключено{' '}
                {new Date(c.createdAt).toLocaleDateString('uk', { day: 'numeric', month: 'long' })}
              </span>
              <button type="button" className="btn" onClick={() => disconnect(c.id)}>
                Відключити
              </button>
            </div>
          ))}
          {problem && <p role="alert">Не вдалося дізнатися, що підключено.</p>}
          <details open={connections?.length === 0}>
            <summary>Як підключити</summary>
            <ol>
              <li>
                Відкрийте{' '}
                <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">
                  конектори Claude
                </a>{' '}
                і виберіть Add → Add custom connector.
              </li>
              <li>
                Вставте адресу <code>{address()}</code> і натисніть Continue, потім Add.
              </li>
              <li>Натисніть Connect і дозвольте доступ.</li>
            </ol>
            <button
              type="button"
              className="btn wide"
              onClick={() =>
                void navigator.clipboard.writeText(address()).then(() => setCopied(true))
              }
            >
              {copied ? 'Скопійовано' : 'Скопіювати адресу'}
            </button>
            <p className="muted small">
              Після цього Claude працює і в застосунку на телефоні. Для Claude Code:{' '}
              <code>claude mcp add --transport http ai-ladder {address()}</code>
            </p>
          </details>
        </>
      )}
      <Questions />
    </section>
  );
}

function Questions() {
  const { events } = useApp();
  const asked = inOrder(events)
    .flatMap((e) => (e.type === 'question_logged' ? [{ id: e.id, ...e.payload }] : []))
    .reverse();
  if (!asked.length) return null;
  return (
    <details>
      <summary>
        Ваші питання до Claude: {plural(asked.length, 'запис', 'записи', 'записів')}
      </summary>
      <dl>
        {asked.map((q) => (
          <div key={q.id}>
            <dt>{q.question}</dt>
            <dd>{q.answer}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
