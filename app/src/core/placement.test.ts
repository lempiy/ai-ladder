import type { Bundle, BundleLab, Placement } from '@ai-ladder/tools/bundle';
import { expect, test } from 'vitest';
import { knownLessons, placementQuestions } from './placement';
import { computeProgress, type Progress } from './progress';
import { lessonsLeft, lessonState, nextLesson } from './session';

const q = (id: string, ...lessons: string[]) => ({ lessons, question: { id } });
const placement = {
  phase: 1,
  questions: [q('a', 'l1'), q('b', 'l1', 'l2'), q('c', 'l2'), q('d', 'l3')],
} as unknown as Placement;
const progress = (over: Partial<Progress> = {}): Progress => ({
  ...computeProgress([], '2026-12-23'),
  ...over,
});

test('a lesson is known only when every question about it is right', () => {
  const known = (...right: string[]) =>
    knownLessons(placement.questions, new Set(right), progress());
  expect(known('a', 'b', 'c', 'd')).toEqual(['l1', 'l2', 'l3']);
  expect(known('a', 'c', 'd')).toEqual(['l3']);
  expect(known()).toEqual([]);
});

test('finished lessons are not asked about, and never become known', () => {
  const after = progress({ done: new Set(['l1']) });
  const asked = placementQuestions(placement, after);
  expect(asked.map((x) => x.question.id)).toEqual(['b', 'c', 'd']);
  expect(knownLessons(asked, new Set(['b', 'c', 'd']), after)).toEqual(['l2', 'l3']);
});

test('known lessons are skipped, and count for the boss', () => {
  const lessons = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }];
  const bundle = {
    lessons,
    roadmap: { phases: [{ id: 1, modules: [{ lessons }] }] },
  } as unknown as Bundle;
  const boss = { kind: 'boss', phase: 1, after: 'l3' } as BundleLab;
  const lab = { kind: 'lab', phase: 1, after: 'l3' } as BundleLab;

  const some = progress({ known: new Set(['l1', 'l3']) });
  expect(nextLesson(bundle, some)?.id).toBe('l2');
  expect(lessonState('l1', bundle, some)).toBe('known');
  expect(lessonsLeft(boss, bundle, some)).toBe(1);
  expect(lessonsLeft(lab, bundle, some)).toBe(0);

  const all = progress({ known: new Set(['l1', 'l3']), done: new Set(['l1', 'l2']) });
  expect(lessonState('l1', bundle, all)).toBe('done');
  expect(lessonsLeft(boss, bundle, all)).toBe(0);
});
