import { parse } from 'yaml';

export const MAIN_SECTIONS = ['Питання', 'Суть', 'Аналогія', 'Підсумок'] as const;
export const PLAIN_SECTION = 'Простими словами';
export const PLAIN_BLOCKS = ['Як це називається насправді', 'Де аналогія не працює'] as const;

export interface LessonSource {
  meta: unknown;
  sections: { title: string; body: string }[];
}

export function parseLesson(source: string): LessonSource {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error('missing frontmatter');
  const [, frontmatter = '', body = ''] = match;
  const parts = body.split(/^## +(.+)$/m);
  if (parts[0]?.trim()) throw new Error('text before the first section');
  const sections: LessonSource['sections'] = [];
  for (let i = 1; i < parts.length; i += 2) {
    sections.push({ title: (parts[i] ?? '').trim(), body: (parts[i + 1] ?? '').trim() });
  }
  return { meta: parse(frontmatter), sections };
}

/** Words a reader reads: letters or digits, ignoring Markdown syntax and link targets. */
export function countWords(markdown: string): number {
  const text = markdown.replace(/\]\([^)]*\)/g, ']');
  return text.match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export function mainMarkdown({ sections }: LessonSource): string {
  return sections
    .filter((s) => s.title !== PLAIN_SECTION)
    .map((s) => `## ${s.title}\n\n${s.body}`)
    .join('\n\n');
}

export function plainMarkdown({ sections }: LessonSource): string {
  return sections.find((s) => s.title === PLAIN_SECTION)?.body ?? '';
}

export function sectionProblems(lesson: LessonSource): string[] {
  const problems: string[] = [];
  const titles = lesson.sections.map((s) => s.title);
  const expected = [...MAIN_SECTIONS, PLAIN_SECTION];
  if (titles.join('|') !== expected.join('|')) {
    problems.push(`sections must be: ${expected.join(', ')}; found: ${titles.join(', ')}`);
  }
  for (const s of lesson.sections) if (!s.body) problems.push(`section "${s.title}" is empty`);

  const plain = plainMarkdown(lesson);
  const blocks = [...plain.matchAll(/^### +(.+)$/gm)].map((m) => (m[1] ?? '').trim());
  if (blocks.join('|') !== PLAIN_BLOCKS.join('|')) {
    problems.push(`"${PLAIN_SECTION}" must end with the blocks: ${PLAIN_BLOCKS.join(', ')}`);
  }

  const limits: [string, number, number, number][] = [
    ['lesson', countWords(mainMarkdown(lesson)), 250, 450],
    [`"${PLAIN_SECTION}"`, countWords(plain), 120, 250],
  ];
  for (const [name, words, min, max] of limits) {
    if (words < min || words > max) problems.push(`${name} has ${words} words, need ${min}–${max}`);
  }
  return problems;
}
