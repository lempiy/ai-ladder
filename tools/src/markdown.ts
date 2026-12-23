import type { Element, ElementContent, Root } from 'hast';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import { PLAIN_BLOCKS } from './lesson';
import type { Term } from './schema';

const SKIPPED_TAGS = new Set(['a', 'button', 'code', 'pre', 'h1', 'h2', 'h3']);

export type TermMatcher = (text: string) => { start: number; end: number; id: string }[];

export function termMatcher(glossary: Term[]): TermMatcher {
  const byName = new Map<string, string>();
  for (const t of glossary)
    for (const name of [t.term, ...t.aliases]) byName.set(name.toLowerCase(), t.id);
  if (byName.size === 0) return () => [];
  // Longest first, so "KV-кеш" wins over "кеш".
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(RegExp.escape);
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_-])(?:${names.join('|')})(?![\\p{L}\\p{N}_-])`,
    'giu',
  );
  return (text) =>
    [...text.matchAll(pattern)].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
      id: byName.get(m[0].toLowerCase()) ?? '',
    }));
}

/** Turns the first mention of each term into a button. In the plain version, only the naming block. */
function linkTerms(match: TermMatcher, plain: boolean, found: Set<string>) {
  return (tree: Root) => {
    let active = !plain;
    visit(tree, (node, index, parent) => {
      if (node.type === 'element') {
        if (plain && node.tagName === 'h3') active = textOf(node) === PLAIN_BLOCKS[0];
        if (SKIPPED_TAGS.has(node.tagName)) return SKIP;
      }
      if (!active || node.type !== 'text' || !parent || index === undefined) return;
      const parts: ElementContent[] = [];
      let last = 0;
      for (const { start, end, id } of match(node.value)) {
        if (found.has(id)) continue;
        found.add(id);
        if (start > last) parts.push({ type: 'text', value: node.value.slice(last, start) });
        parts.push({
          type: 'element',
          tagName: 'button',
          properties: { type: 'button', className: ['term'], dataTerm: id },
          children: [{ type: 'text', value: node.value.slice(start, end) }],
        });
        last = end;
      }
      if (parts.length === 0) return;
      if (last < node.value.length) parts.push({ type: 'text', value: node.value.slice(last) });
      parent.children.splice(index, 1, ...parts);
      return [SKIP, index + parts.length];
    });
  };
}

function textOf(node: Element): string {
  return node.children.map((c) => (c.type === 'text' ? c.value : '')).join('');
}

/** Makes wide tables and code scrollable from the keyboard, and empty corner headers plain cells. */
function accessibleBlocks() {
  return (tree: Root) => {
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre')
        node.properties = { role: 'group', ariaLabel: 'Код', tabIndex: 0 };
    });
    visit(tree, 'element', (node, index, parent) => {
      if (node.tagName !== 'table' || !parent || index === undefined) return;
      const wrapper: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: ['table'], role: 'group', ariaLabel: 'Таблиця', tabIndex: 0 },
        children: [node],
      };
      parent.children[index] = wrapper;
      visit(node, 'element', (cell) => {
        if (cell.tagName === 'th' && cell.children.length === 0) cell.tagName = 'td';
      });
      return SKIP;
    });
  };
}

export function renderMarkdown(markdown: string, match: TermMatcher, { plain = false } = {}) {
  const terms = new Set<string>();
  const html = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(() => linkTerms(match, plain, terms))
    .use(accessibleBlocks)
    .use(rehypeStringify)
    .processSync(markdown)
    .toString();
  return { html, terms: [...terms] };
}
