import type { Ref } from 'react';
import { useApp } from './context';

/** The HTML comes from our own Markdown; the build drops raw HTML. */
export function Prose({ html, ref }: { html: string; ref?: Ref<HTMLElement> }) {
  const { openTerm } = useApp();
  return (
    <article
      ref={ref}
      className="prose"
      onClick={(e) => {
        const term = (e.target as HTMLElement).closest<HTMLElement>('[data-term]');
        if (term?.dataset.term) openTerm(term.dataset.term, term.getBoundingClientRect());
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export const Sources = ({ sources }: { sources: { title: string; url: string }[] }) => (
  <details className="sources">
    <summary>Джерела</summary>
    <ul>
      {sources.map((s) => (
        <li key={s.url}>
          <a href={s.url} target="_blank" rel="noreferrer">
            {s.title}
          </a>
        </li>
      ))}
    </ul>
  </details>
);
