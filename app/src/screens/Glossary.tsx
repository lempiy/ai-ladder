import { useState } from 'react';
import { useApp } from '../ui/context';

export function Glossary() {
  const { bundle, openTerm } = useApp();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const terms = bundle.glossary
    .filter((t) => [t.term, t.en, ...t.aliases].some((n) => n.toLowerCase().includes(q)))
    .sort((a, b) => a.term.localeCompare(b.term, 'uk'));

  return (
    <main>
      <h1>Словник</h1>
      <label className="field">
        <span>Пошук українською або англійською</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <ul className="terms">
        {terms.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              onClick={(e) => openTerm(t.id, e.currentTarget.getBoundingClientRect())}
            >
              <strong>{t.term}</strong>
              <span className="muted small" lang="en">
                {t.en}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {terms.length === 0 && <p className="muted">Нічого не знайдено.</p>}
    </main>
  );
}
