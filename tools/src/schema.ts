import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use kebab-case');
const httpsUrl = z.url({ protocol: /^https$/ });

/** Each id has a component in app/src/interactives; the app's typecheck enforces it. */
export const INTERACTIVES = [
  'gpu-memory-calculator',
  'kv-cache-fill',
  'batching-simulator',
] as const;
export type InteractiveId = (typeof INTERACTIVES)[number];
const interactive = z.enum(INTERACTIVES);
const sources = z.array(z.strictObject({ title: z.string().min(1), url: httpsUrl })).min(1);

/** The step with a video, an animation or a simulation takes about three minutes. */
const MAX_VIDEO = 240;

export const lessonMetaSchema = z.strictObject({
  id,
  phase: z.int().min(1),
  module: id,
  title: z.string().min(1),
  status: z.enum(['draft', 'ready']),
  minutes: z.int().min(1).max(10),
  prerequisites: z.array(id),
  concepts: z.array(id).min(1),
  interactive: interactive.optional(),
  explainer: interactive.optional(),
  video: z
    .strictObject({
      youtube_id: z.string().regex(/^[\w-]{11}$/, 'must be the 11 characters after v='),
      title: z.string().min(1),
      channel: z.string().min(1),
      /** Seconds. The lesson shows only this part. */
      start: z.int().min(0),
      end: z.int().positive(),
      /** What to look for while watching. */
      focus: z.string().min(1),
    })
    .refine((v) => v.end > v.start, 'video must end after it starts')
    .refine((v) => v.end - v.start <= MAX_VIDEO, `video must be at most ${MAX_VIDEO} seconds`)
    .optional(),
  sources,
  analogy_hint: z.string().optional(),
  /** Review cards the learner gets after finishing the lesson. */
  cards: z
    .array(z.strictObject({ id, concept: id, front: z.string().min(1), back: z.string().min(1) }))
    .min(1),
});

const questionBase = {
  id,
  difficulty: z.int().min(1).max(3),
  concepts: z.array(id).min(1),
  prompt: z.string().min(1),
  explanation: z.string().min(1),
  /** Kept out of the default test; used for adaptive difficulty and weak concepts. */
  reserve: z.boolean().default(false),
};
const options = z.array(z.string().min(1)).min(3).max(6);
const index = z.int().min(0);

export const questionSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ ...questionBase, type: z.literal('single'), options, answer: index }),
    z.strictObject({ ...questionBase, type: z.literal('scenario'), options, answer: index }),
    z.strictObject({
      ...questionBase,
      type: z.literal('multi'),
      options,
      answer: z.array(index).min(1),
    }),
    /** `answer` lists option indexes in the correct order. */
    z.strictObject({
      ...questionBase,
      type: z.literal('order'),
      options,
      answer: z.array(index).min(3),
    }),
    z.strictObject({
      ...questionBase,
      type: z.literal('numeric'),
      answer: z.number(),
      tolerance: z.number().min(0),
      unit: z.string().optional(),
    }),
  ])
  .superRefine((q, ctx) => {
    if (q.type === 'numeric') return;
    const answers = Array.isArray(q.answer) ? q.answer : [q.answer];
    const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['answer'], message });
    if (answers.some((a) => a >= q.options.length)) fail('answer points to a missing option');
    if (new Set(answers).size !== answers.length) fail('answer repeats an option');
    if (new Set(q.options).size !== q.options.length) fail('options repeat');
    if (q.type === 'order' && answers.length !== q.options.length)
      fail('order must use every option');
  });

export const quizSchema = z.array(questionSchema);

/** The test before a phase. A lesson counts as known when every question that names it is right. */
export const placementSchema = z
  .array(z.strictObject({ lessons: z.array(id).min(1), question: questionSchema }))
  .min(10)
  .max(15);

export const glossarySchema = z.array(
  z.strictObject({
    id,
    term: z.string().min(1),
    en: z.string().min(1),
    aliases: z.array(z.string().min(1)),
    short: z.string().min(1),
    first_lesson: id,
    source: httpsUrl,
  }),
);

export const roadmapSchema = z.strictObject({
  phases: z.array(
    z.strictObject({
      id: z.int().min(1),
      title: z.string().min(1),
      weeks: z.string().min(1),
      goal: z.string().min(1),
      /** Empty until the phase is written; the full plan is in docs/COURSE_OUTLINE.md. */
      modules: z.array(
        z.strictObject({
          id,
          title: z.string().min(1),
          lessons: z.array(z.strictObject({ id, title: z.string().min(1) })).min(1),
        }),
      ),
    }),
  ),
});

const LAB_XP = { lab: [100, 200], boss: [500, 500] } as const;

const labFields = z.strictObject({
  id,
  /** A boss is the project of a phase. It opens when every lesson of the phase is behind. */
  kind: z.enum(['lab', 'boss']).default('lab'),
  phase: z.int().min(1),
  /** The lab uses everything up to this lesson, and is offered after it. */
  after: id,
  title: z.string().min(1),
  status: z.enum(['draft', 'ready']),
  /** How long it takes, for example "2–3". */
  hours: z.string().min(1),
  xp: z.int(),
  task: z.string().min(1),
  evidence: z.array(z.string().min(1)).min(1),
  rubric: z.array(z.strictObject({ id, criterion: z.string().min(1) })).min(1),
  sources,
});
export const labSchema = labFields.superRefine(({ kind, xp }, ctx) => {
  const [min, max] = LAB_XP[kind];
  if (xp < min || xp > max)
    ctx.addIssue({ code: 'custom', path: ['xp'], message: `a ${kind} earns ${min}–${max} XP` });
});

export type LessonMeta = z.infer<typeof lessonMetaSchema>;
export type Question = z.infer<typeof questionSchema>;
export type PlacementQuestion = z.infer<typeof placementSchema>[number];
export type Term = z.infer<typeof glossarySchema>[number];
export type Roadmap = z.infer<typeof roadmapSchema>;
export type Lab = z.infer<typeof labSchema>;
