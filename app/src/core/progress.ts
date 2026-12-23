import { addDays, weekStart } from './day';
import { type AppEvent, inOrder } from './events';

export const XP = { lesson: 10, correctAnswer: 4, quizMax: 20, review: 2 };

/** How many misses make a concept weak. */
const WEAK_FROM = 2;

export const LEVELS = [
  { title: 'LLM-користувач', from: 0 },
  { title: 'LLM-практик', from: 500 },
  { title: 'Serving-інженер', from: 1500 },
  { title: 'GPU-оператор', from: 3500 },
  { title: 'Platform-інженер', from: 6000 },
  { title: 'Platform Architect', from: 9000 },
];

export interface Progress {
  /** Lessons whose test is finished. */
  done: Set<string>;
  /** Lessons skipped after the placement test. A lesson can be known and then done as well. */
  known: Set<string>;
  /** Phases whose placement test is finished. */
  placed: Set<number>;
  /** Lessons read, with or without the test. */
  read: Set<string>;
  xp: number;
  level: { number: number; title: string; from: number; next?: number };
  streak: number;
  weak: Set<string>;
  passedLabs: Set<string>;
  /** A run of perfect tests, newest last. */
  perfectRun: number;
  finishedToday: boolean;
}

/**
 * The same events give the same progress on every device. The server repeats these rules for Claude in
 * server/internal/learning; testdata/progress.json keeps the two the same.
 */
export function computeProgress(events: AppEvent[], today: string): Progress {
  const read = new Set<string>();
  const done = new Set<string>();
  const known = new Set<string>();
  const placed = new Set<number>();
  const activeDays = new Set<string>();
  const answered = new Set<string>();
  const quizXp = new Map<string, number>();
  const misses = new Map<string, number>();
  const passedLabs = new Map<string, number>();
  let reviews = 0;
  let perfectRun = 0;
  let finishedToday = false;

  for (const e of inOrder(events)) {
    switch (e.type) {
      case 'lesson_completed':
        read.add(e.payload.lessonId);
        break;
      case 'quiz_answered': {
        const { lessonId, questionId, correct, concepts } = e.payload;
        const key = `${lessonId}/${questionId}`;
        // Only the first answer to a question earns XP, so repeating a test does not inflate it.
        if (correct && !answered.has(key)) {
          const xp = (quizXp.get(lessonId) ?? 0) + XP.correctAnswer;
          quizXp.set(lessonId, Math.min(xp, XP.quizMax));
        }
        answered.add(key);
        for (const c of concepts) {
          const n = misses.get(c) ?? 0;
          misses.set(c, correct ? Math.max(0, n - 1) : n + 1);
        }
        break;
      }
      case 'quiz_completed':
        done.add(e.payload.lessonId);
        activeDays.add(e.localDay);
        perfectRun = e.payload.correct === e.payload.total ? perfectRun + 1 : 0;
        if (e.localDay === today) finishedToday = true;
        break;
      case 'weak_concept_marked':
        misses.set(e.payload.concept, Math.max(WEAK_FROM, misses.get(e.payload.concept) ?? 0));
        break;
      case 'lab_reviewed': {
        const { labId, verdict, xp } = e.payload;
        if (verdict === 'passed' && !passedLabs.has(labId)) passedLabs.set(labId, xp);
        break;
      }
      case 'placement_completed':
        placed.add(e.payload.phase);
        for (const id of e.payload.known) known.add(id);
        activeDays.add(e.localDay);
        break;
      case 'card_reviewed':
        reviews++;
        activeDays.add(e.localDay);
        break;
    }
  }

  const sum = (xp: Map<string, number>) => [...xp.values()].reduce((a, b) => a + b, 0);
  const xp = read.size * XP.lesson + sum(quizXp) + sum(passedLabs) + reviews * XP.review;
  return {
    done,
    known,
    placed,
    read,
    xp,
    level: levelFor(xp),
    streak: streak(activeDays, today),
    weak: new Set([...misses].filter(([, n]) => n >= WEAK_FROM).map(([c]) => c)),
    passedLabs: new Set(passedLabs.keys()),
    perfectRun,
    finishedToday,
  };
}

export function levelFor(xp: number): Progress['level'] {
  const i = LEVELS.findLastIndex((l) => xp >= l.from);
  const level = LEVELS[i] ?? { title: '', from: 0 };
  return { number: i + 1, ...level, next: LEVELS[i + 1]?.from };
}

/** Days in a row with activity. One missed day per week (Monday to Sunday) does not break it. */
export function streak(activeDays: Set<string>, today: string): number {
  const first = [...activeDays].sort()[0];
  if (!first) return 0;
  const frozenWeeks = new Set<string>();
  let count = 0;
  // Today still can be done, so an inactive today is not a miss.
  for (let day = activeDays.has(today) ? today : addDays(today, -1); day >= first;) {
    if (activeDays.has(day)) count++;
    else if (frozenWeeks.has(weekStart(day))) break;
    else frozenWeeks.add(weekStart(day));
    day = addDays(day, -1);
  }
  return count;
}
