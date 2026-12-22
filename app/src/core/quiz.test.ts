import type { Question } from '@ai-ladder/tools/bundle';
import { describe, expect, test } from 'vitest';
import { extraQuestion, isCorrect, parseNumber, pickQuestions, shuffled } from './quiz';

const base = { concepts: ['kv'], prompt: 'p', explanation: 'e', difficulty: 1, reserve: false };
const single = (id: string, over: Partial<typeof base> = {}): Question => ({
  ...base,
  ...over,
  id,
  type: 'single',
  options: ['a', 'b', 'c'],
  answer: 0,
});
const multi: Question = {
  ...base,
  id: 'm',
  type: 'multi',
  options: ['a', 'b', 'c'],
  answer: [0, 2],
};
const order: Question = {
  ...base,
  id: 'o',
  type: 'order',
  options: ['a', 'b', 'c'],
  answer: [2, 0, 1],
};
const numeric: Question = { ...base, id: 'n', type: 'numeric', answer: 1.8, tolerance: 0.05 };

describe('isCorrect', () => {
  test.each([
    [single('s'), 0, true],
    [single('s'), 1, false],
    [multi, [2, 0], true],
    [multi, [0], false],
    [multi, [0, 1, 2], false],
    [multi, [0, 1], false],
    [order, [2, 0, 1], true],
    [order, [0, 1, 2], false],
    [numeric, 1.83, true],
    [numeric, 1.85, true],
    [numeric, 1.86, false],
  ])('%#', (q, answer, expected) => {
    expect(isCorrect(q, answer)).toBe(expected);
  });
});

test('parses numbers the way people type them', () => {
  expect(parseNumber('1,8')).toBe(1.8);
  expect(parseNumber(' 1 000 ')).toBe(1000);
  for (const bad of ['', 'abc', '1,2,3', '1e3']) expect(parseNumber(bad)).toBeUndefined();
});

test('reserves stay out until three perfect tests in a row', () => {
  const bank = [
    single('easy'),
    single('mid', { difficulty: 2 }),
    single('hard', { difficulty: 3, reserve: true }),
  ];
  expect(pickQuestions(bank, 2).map((q) => q.id)).toEqual(['easy', 'mid']);
  expect(pickQuestions(bank, 3).map((q) => q.id)).toEqual(['hard', 'mid']);
});

test('the extra question targets a weak concept and is never a repeat', () => {
  const [a, b] = [single('a'), single('b', { reserve: true })];
  expect(extraQuestion([a, b], [a], new Set(['kv']))?.id).toBe('b');
  expect(extraQuestion([a, b], [a], new Set())).toBeUndefined();
  expect(extraQuestion([a, b], [a, b], new Set(['kv']))).toBeUndefined();
});

test('shuffling keeps every option and puts the first one everywhere', () => {
  const first = new Set<number>();
  for (let i = 0; i < 200; i++) {
    const order = shuffled(4);
    expect([...order].sort()).toEqual([0, 1, 2, 3]);
    first.add(order.indexOf(0));
  }
  expect(first.size).toBe(4);
});
