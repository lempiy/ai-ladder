import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parse } from 'yaml';
import type { z } from 'zod';
import type { Placement } from './bundle';
import { type LessonSource, parseLesson, sectionProblems } from './lesson';
import {
  glossarySchema,
  type Lab,
  labSchema,
  type LessonMeta,
  lessonMetaSchema,
  placementSchema,
  type Question,
  quizSchema,
  type Roadmap,
  roadmapSchema,
  type Term,
} from './schema';

export interface Lesson {
  meta: LessonMeta;
  source: LessonSource;
  questions: Question[];
}

export interface Content {
  roadmap: Roadmap;
  glossary: Term[];
  lessons: Lesson[];
  labs: Lab[];
  placements: Placement[];
}

export interface Problem {
  file: string;
  message: string;
}

export async function loadContent(dir: string) {
  const problems: Problem[] = [];
  const error = (file: string, message: string) => problems.push({ file, message });

  async function read<T>(file: string, schema: z.ZodType<T>): Promise<T | undefined> {
    try {
      return check(file, schema, parse(await readFile(join(dir, file), 'utf8')));
    } catch (e) {
      error(file, e instanceof Error ? e.message : String(e));
    }
  }
  function check<T>(file: string, schema: z.ZodType<T>, value: unknown): T | undefined {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    for (const i of result.error.issues)
      error(file, `${i.path.join('.') || '(root)'}: ${i.message}`);
  }
  async function list(sub: string, ext: string) {
    const names = await readdir(join(dir, sub), { recursive: true }).catch((e: unknown) => {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return [];
      throw e;
    });
    return names
      .filter((n) => n.endsWith(ext) && !n.endsWith('.voice.md'))
      .sort()
      .map((n) => join(sub, n));
  }

  const roadmap = (await read('roadmap.yaml', roadmapSchema)) ?? { phases: [] };
  const glossary = (await read('glossary.yaml', glossarySchema)) ?? [];

  const lessons: Lesson[] = [];
  for (const file of await list('lessons', '.md')) {
    try {
      const source = parseLesson(await readFile(join(dir, file), 'utf8'));
      for (const p of sectionProblems(source)) error(file, p);
      const meta = check(file, lessonMetaSchema, source.meta);
      if (!meta) continue;
      if (basename(file, '.md') !== meta.id) error(file, `file name must match id "${meta.id}"`);
      if (!file.includes(join('lessons', String(meta.phase), '/')))
        error(file, `must be in lessons/${meta.phase}/`);
      const questions = (await read(join('quizzes', `${meta.id}.yaml`), quizSchema)) ?? [];
      lessons.push({ meta, source, questions });
    } catch (e) {
      error(file, e instanceof Error ? e.message : String(e));
    }
  }
  for (const file of await list('quizzes', '.yaml')) {
    if (!lessons.some((l) => l.meta.id === basename(file, '.yaml'))) error(file, 'no such lesson');
  }
  const labs: Lab[] = [];
  for (const file of await list('labs', '.yaml')) {
    const lab = await read(file, labSchema);
    if (!lab) continue;
    if (basename(file, '.yaml') !== lab.id) error(file, `file name must match id "${lab.id}"`);
    labs.push(lab);
  }

  const placements: Placement[] = [];
  for (const file of await list('placement', '.yaml')) {
    const questions = await read(file, placementSchema);
    if (questions) placements.push({ phase: Number(basename(file, '.yaml')), questions });
  }

  const content: Content = { roadmap, glossary, lessons, labs, placements };
  problems.push(...crossCheck(content));
  return { content, problems };
}

/** Rules that span files. */
export function crossCheck({ roadmap, glossary, lessons, labs, placements }: Content): Problem[] {
  const problems: Problem[] = [];
  const add = (file: string, message: string) => problems.push({ file, message });

  const planned = roadmap.phases.flatMap((p) =>
    p.modules.flatMap((m) => m.lessons.map((l) => ({ ...l, phase: p.id, module: m.id }))),
  );
  const position = new Map(planned.map((l, i) => [l.id, i]));
  for (const dup of duplicates(planned.map((l) => l.id)))
    add('roadmap.yaml', `lesson "${dup}" is listed twice`);

  const terms = new Set(glossary.map((t) => t.id));
  for (const dup of duplicates(glossary.map((t) => t.id)))
    add('glossary.yaml', `term "${dup}" is defined twice`);
  for (const dup of duplicates(
    glossary.flatMap((t) => [...new Set([t.term, ...t.aliases].map((n) => n.toLowerCase()))]),
  ))
    add('glossary.yaml', `"${dup}" belongs to two terms`);
  for (const t of glossary)
    if (!position.has(t.first_lesson))
      add('glossary.yaml', `${t.id}: first_lesson "${t.first_lesson}" is not in the roadmap`);

  const cardIds: string[] = [];
  for (const { meta, questions } of lessons) {
    const file = `lessons/${meta.phase}/${meta.id}.md`;
    const quizFile = `quizzes/${meta.id}.yaml`;
    const own = planned.find((l) => l.id === meta.id);
    if (!own) add(file, 'lesson is not in the roadmap');
    else {
      if (own.phase !== meta.phase || own.module !== meta.module)
        add(file, `roadmap has it in phase ${own.phase}, module "${own.module}"`);
      if (own.title !== meta.title) add(file, `title differs from the roadmap: "${own.title}"`);
    }
    for (const p of meta.prerequisites) {
      const at = position.get(p);
      if (at === undefined) add(file, `unknown prerequisite "${p}"`);
      else if (at >= (position.get(meta.id) ?? 0)) add(file, `prerequisite "${p}" comes later`);
    }
    for (const c of [...meta.concepts, ...meta.cards.map((card) => card.concept)])
      if (!terms.has(c)) add(file, `concept "${c}" is not in the glossary`);
    for (const c of questions.flatMap((q) => q.concepts))
      if (!terms.has(c)) add(quizFile, `concept "${c}" is not in the glossary`);
    for (const c of meta.concepts)
      if (!questions.some((q) => q.concepts.includes(c)))
        add(quizFile, `no question checks concept "${c}"`);
    for (const dup of duplicates(questions.map((q) => q.id)))
      add(quizFile, `question "${dup}" is defined twice`);
    const reserve = questions.filter((q) => q.reserve).length;
    if (questions.length - reserve !== 5)
      add(quizFile, `need exactly 5 main questions, found ${questions.length - reserve}`);
    if (reserve < 3 || reserve > 5) add(quizFile, `need 3–5 reserve questions, found ${reserve}`);
    cardIds.push(...meta.cards.map((c) => c.id));
  }
  for (const lab of labs) {
    const file = `labs/${lab.id}.yaml`;
    const after = planned.find((l) => l.id === lab.after);
    if (after?.phase !== lab.phase) add(file, `no lesson "${lab.after}" in phase ${lab.phase}`);
    for (const dup of duplicates(lab.rubric.map((r) => r.id)))
      add(file, `criterion "${dup}" is defined twice`);
  }
  for (const { phase, questions } of placements) {
    const file = `placement/${phase}.yaml`;
    const own = planned.filter((l) => l.phase === phase).map((l) => l.id);
    const asked = new Set(questions.flatMap((q) => q.lessons));
    for (const l of asked) if (!own.includes(l)) add(file, `no lesson "${l}" in phase ${phase}`);
    for (const l of own) if (!asked.has(l)) add(file, `no question checks lesson "${l}"`);
    for (const c of questions.flatMap((q) => q.question.concepts))
      if (!terms.has(c)) add(file, `concept "${c}" is not in the glossary`);
    for (const dup of duplicates(questions.map((q) => q.question.id)))
      add(file, `question "${dup}" is defined twice`);
  }
  for (const dup of duplicates(cardIds)) add('lessons', `card "${dup}" is defined twice`);
  return problems;
}

function duplicates(values: string[]): string[] {
  return [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
}
