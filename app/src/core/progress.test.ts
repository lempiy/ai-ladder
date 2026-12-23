import type { Bundle } from '@ai-ladder/tools/bundle';
import { describe, expect, test } from 'vitest';
import shared from '../../../testdata/progress.json';
import { cardsFromEvents, dueCards } from './cards';
import type { AppEvent, EventBody } from './events';
import { computeProgress, levelFor, streak } from './progress';

const TODAY = '2026-12-23'; // Wednesday
let seq = 0;
const ev = (body: EventBody, day = TODAY): AppEvent => ({
  ...body,
  id: String(seq),
  clientTs: `${day}T10:00:00.${String(seq++).padStart(3, '0')}Z`,
  localDay: day,
  contentVersion: 'v',
  synced: 0,
});
const answer = (questionId: string, correct: boolean, lessonId = 'l1') =>
  ev({
    type: 'quiz_answered',
    payload: { lessonId, questionId, answer: 0, correct, concepts: ['kv'] },
  });
const quiz = (correct: number, day = TODAY, lessonId = 'l1') =>
  ev({ type: 'quiz_completed', payload: { lessonId, correct, total: 5 } }, day);

test('a full session: lesson 10 + quiz 20', () => {
  const events = [
    ev({ type: 'lesson_completed', payload: { lessonId: 'l1' } }),
    ...['a', 'b', 'c', 'd', 'e'].map((q) => answer(q, true)),
    quiz(5),
  ];
  const p = computeProgress(events, TODAY);
  expect(p.xp).toBe(30);
  expect(p.finishedToday).toBe(true);
  expect([...p.done]).toEqual(['l1']);
});

test('repeating a lesson or its test does not add XP', () => {
  const once = [ev({ type: 'lesson_completed', payload: { lessonId: 'l1' } }), answer('a', true)];
  const twice = [
    ...once,
    ev({ type: 'lesson_completed', payload: { lessonId: 'l1' } }),
    answer('a', true),
  ];
  expect(computeProgress(twice, TODAY).xp).toBe(computeProgress(once, TODAY).xp);
});

test('correcting a mistake later does not earn XP for that question', () => {
  expect(computeProgress([answer('a', false), answer('a', true)], TODAY).xp).toBe(0);
});

test('quiz XP is capped at 20 even with an extra question', () => {
  const events = ['a', 'b', 'c', 'd', 'e', 'f'].map((q) => answer(q, true));
  expect(computeProgress(events, TODAY).xp).toBe(20);
});

test('a concept is weak after two misses and recovers with a correct answer', () => {
  const misses = [answer('a', false), answer('b', false)];
  expect(computeProgress(misses, TODAY).weak.has('kv')).toBe(true);
  expect(computeProgress([...misses, answer('c', true)], TODAY).weak.has('kv')).toBe(false);
});

test('the order of the log does not matter', () => {
  const events = [answer('a', false), answer('a', true), quiz(5), quiz(3, TODAY, 'l2')];
  const a = computeProgress(events, TODAY);
  const b = computeProgress([...events].reverse(), TODAY);
  expect(b).toEqual(a);
  expect(a.perfectRun).toBe(0);
});

describe('streak', () => {
  const days = (...d: number[]) => new Set(d.map((n) => `2026-12-${String(n).padStart(2, '0')}`));
  test.each([
    ['no activity', days(), 0],
    ['today only', days(23), 1],
    ['yesterday still counts before today is done', days(21, 22), 2],
    ['one missed day a week is forgiven', days(20, 21, 23), 3],
    ['two missed days in one week break it', days(20, 23), 1],
    ['each week has its own freeze', days(18, 20, 21, 23), 4],
    ['the days before the first activity use no freeze', days(22, 23), 2],
    ['a long gap ends it', days(1, 2), 0],
  ])('%s', (_name, active, expected) => {
    expect(streak(active, TODAY)).toBe(expected);
  });
});

test('levels change exactly at the threshold', () => {
  expect(levelFor(499).number).toBe(1);
  expect(levelFor(500)).toMatchObject({ number: 2, title: 'LLM-практик', next: 1500 });
  expect(levelFor(99999)).toMatchObject({ number: 6, next: undefined });
});

describe('the same rules as on the server', () => {
  const bundle = {
    lessons: [{ cards: shared.cards.map((id) => ({ id, concept: 'kv', front: 'f', back: 'b' })) }],
    glossary: [],
  } as unknown as Bundle;

  test.each(shared.cases)('$name', ({ events, want }) => {
    const log = events.flatMap((e) =>
      Array.from({ length: 'repeat' in e ? (e.repeat ?? 1) : 1 }, () => e as unknown as AppEvent),
    );
    const p = computeProgress(log, shared.today);
    expect({
      xp: p.xp,
      level: p.level.number,
      streak: p.streak,
      done: [...p.done],
      known: [...p.known],
      finishedToday: p.finishedToday,
      weak: [...p.weak].sort(),
      labs: [...p.passedLabs],
      due: dueCards(cardsFromEvents(log, bundle), new Date(shared.now)).map((c) => c.id),
    }).toEqual(want);
  });
});
