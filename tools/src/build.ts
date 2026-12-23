import { createHash } from 'node:crypto';
import type { Bundle } from './bundle';
import type { Content } from './content';
import { mainMarkdown, plainMarkdown } from './lesson';
import { renderMarkdown, termMatcher } from './markdown';

export function buildBundle(content: Content, { drafts = false } = {}): Bundle {
  const { roadmap, glossary } = content;
  const match = termMatcher(glossary);
  const order = roadmap.phases.flatMap((p) => p.modules.flatMap((m) => m.lessons.map((l) => l.id)));
  const lessons = content.lessons
    .filter((l) => drafts || l.meta.status === 'ready')
    .sort((a, b) => order.indexOf(a.meta.id) - order.indexOf(b.meta.id))
    .map((l) => ({
      ...l.meta,
      html: {
        main: renderMarkdown(mainMarkdown(l.source), match).html,
        plain: renderMarkdown(plainMarkdown(l.source), match, { plain: true }).html,
      },
      questions: l.questions,
    }));
  const labs = content.labs
    .filter((l) => drafts || l.status === 'ready')
    .sort(
      (a, b) =>
        order.indexOf(a.after) - order.indexOf(b.after) ||
        Number(a.kind === 'boss') - Number(b.kind === 'boss'),
    )
    .map(({ task, ...lab }) => ({ ...lab, html: renderMarkdown(task, match).html }));
  // Without its lesson, "known" would mean nothing, so drafts hide the test of the whole phase.
  const placements = content.placements.filter((p) =>
    p.questions.every((q) => q.lessons.every((id) => lessons.some((l) => l.id === id))),
  );
  const body = { roadmap, glossary, lessons, labs, placements };
  const version = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 12);
  return { version, ...body };
}
