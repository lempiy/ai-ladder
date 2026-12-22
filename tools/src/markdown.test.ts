import { expect, test } from 'vitest';
import { countWords } from './lesson';
import { renderMarkdown, termMatcher } from './markdown';
import type { Term } from './schema';

const term = (id: string, name: string, ...aliases: string[]): Term => ({
  id,
  term: name,
  aliases,
  en: id,
  short: id,
  first_lesson: 'l1',
  source: 'https://example.com',
});
const match = termMatcher([term('cache', 'кеш', 'кешу'), term('kv-cache', 'KV-кеш', 'KV-кешу')]);
const linked = (md: string, plain = false) => renderMarkdown(md, match, { plain }).terms;

test('links inflected forms and prefers the longest term', () => {
  const { html, terms } = renderMarkdown('Розмір KV-кешу росте.', match);
  expect(html).toContain(
    '<button type="button" class="term" data-term="kv-cache">KV-кешу</button>',
  );
  expect(terms).toEqual(['kv-cache']);
});

test('ignores parts of Ukrainian words', () => {
  expect(linked('Кешування, перекеш, підкешу')).toEqual([]);
});

test('links only the first mention', () => {
  expect(renderMarkdown('Кеш і кеш. Ще кеш.', match).html.match(/<button/g)).toHaveLength(1);
});

test('skips headings, code and links', () => {
  expect(linked('## Кеш\n\n`кеш` [кеш](https://example.com)')).toEqual([]);
});

test('drops raw HTML', () => {
  expect(renderMarkdown('a <img src=x onerror=alert(1)> b', match).html).not.toContain('<img');
});

test('in plain words, links only the naming block', () => {
  const md =
    'Тут кеш.\n\n### Як це називається насправді\n\n- стіл → KV-кеш\n\n### Де аналогія не працює\n\nКеш.';
  expect(linked(md, true)).toEqual(['kv-cache']);
});

test('tables scroll from the keyboard and have no empty headers', () => {
  const { html } = renderMarkdown('| | A |\n|---|---|\n| b | кеш |', match);
  expect(html).toMatch(
    /^<div class="table" role="group" aria-label="Таблиця" tabindex="0"><table>/,
  );
  expect(html.match(/<table>/g)).toHaveLength(1);
  expect(html).toContain('<td></td>');
  expect(html).toContain('<th>A</th>');
  expect(html).toContain('data-term="cache"');
});

test('counts words, not markup', () => {
  expect(countWords("**Пам'ять** — це [KV-кеш](https://a.b/c d), 16,1 ГБ")).toBe(5);
});
