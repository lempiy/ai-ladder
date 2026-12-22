import 'fake-indexeddb/auto';
import type { Bundle, BundleLesson } from '@ai-ladder/tools/bundle';
import { Rating } from 'ts-fsrs';
import { beforeEach, expect, test } from 'vitest';
import { dueCards } from './cards';
import { completeLesson, db, reviewCard } from './store';

const bundle = { version: 'v1' } as Bundle;
const lesson = {
  id: 'l1',
  cards: [{ id: 'c1', concept: 'kv', front: 'f', back: 'b' }],
} as BundleLesson;
const evening = new Date(2026, 11, 22, 21, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30);

beforeEach(async () => {
  await Promise.all([db.events.clear(), db.cards.clear()]);
});

test('finishing a lesson twice keeps the review history', async () => {
  await completeLesson(lesson, bundle, evening);
  const [card] = await db.cards.toArray();
  if (!card) throw new Error('no card');
  await reviewCard(card, Rating.Good, bundle, evening);
  await completeLesson(lesson, bundle, evening);

  const cards = await db.cards.toArray();
  expect(cards).toHaveLength(1);
  expect(cards[0]?.fsrs.reps).toBe(1);
});

test('a card is due from the morning of its day, whatever time it was reviewed', async () => {
  await completeLesson(lesson, bundle, evening);
  const [card] = await db.cards.toArray();
  if (!card) throw new Error('no card');
  expect(dueCards([card], evening)).toHaveLength(1);

  await reviewCard(card, Rating.Again, bundle, evening);
  const cards = await db.cards.toArray();
  expect(dueCards(cards, at(22, 23))).toHaveLength(0);
  expect(dueCards(cards, at(23, 8))).toHaveLength(1);
});

test('events carry what the server needs to replay them', async () => {
  await completeLesson(lesson, bundle, evening);
  const events = await db.events.toArray();
  expect(events.map((e) => e.type).sort()).toEqual(['card_added', 'lesson_completed']);
  for (const e of events)
    expect(e).toMatchObject({ contentVersion: 'v1', localDay: '2026-12-22', synced: 0 });
});
