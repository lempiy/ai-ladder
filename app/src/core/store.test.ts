import 'fake-indexeddb/auto';
import type { Bundle, BundleLesson } from '@ai-ladder/tools/bundle';
import { Dexie } from 'dexie';
import { createEmptyCard, Rating } from 'ts-fsrs';
import { beforeEach, expect, test } from 'vitest';
import { cardsFromEvents, dueCards } from './cards';
import type { AppEvent, ProfileAnswers } from './events';
import { completeLesson, db, latestProfile, reviewCard } from './store';

const lesson = {
  id: 'l1',
  cards: [{ id: 'c1', concept: 'kv', front: 'f', back: 'b' }],
} as BundleLesson;
const bundle = { version: 'v1', lessons: [lesson], glossary: [] } as unknown as Bundle;
const evening = new Date(2026, 11, 22, 21, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30);

const cards = async () => cardsFromEvents(await db.events.toArray(), bundle);
async function onlyCard() {
  const [card, ...rest] = await cards();
  if (!card || rest.length) throw new Error('expected one card');
  return card;
}

beforeEach(() => db.events.clear());

test('finishing a lesson twice keeps the review history', async () => {
  await completeLesson(lesson, bundle, evening);
  await reviewCard(await onlyCard(), Rating.Good, bundle, evening);
  await completeLesson(lesson, bundle, evening);

  expect((await onlyCard()).fsrs.reps).toBe(1);
  expect(await db.events.where('type').equals('card_added').count()).toBe(1);
});

test('a card is due from the morning of its day, whatever time it was reviewed', async () => {
  await completeLesson(lesson, bundle, evening);
  expect(dueCards(await cards(), evening)).toHaveLength(1);

  await reviewCard(await onlyCard(), Rating.Again, bundle, evening);
  expect(dueCards(await cards(), at(22, 23))).toHaveLength(0);
  expect(dueCards(await cards(), at(23, 8))).toHaveLength(1);
});

test('of two reviews on different devices the later wins, in any order of arrival', async () => {
  await completeLesson(lesson, bundle, evening);
  const card = await onlyCard();
  await reviewCard(card, Rating.Again, bundle, at(23, 9));
  await reviewCard(card, Rating.Easy, bundle, at(23, 8));
  // Through the server and back: dates become strings.
  const events = JSON.parse(JSON.stringify(await db.events.toArray())) as AppEvent[];

  const local = await onlyCard();
  expect(local.fsrs.last_review).toEqual(at(23, 9));
  expect(cardsFromEvents(events, bundle)).toEqual([local]);
  expect(cardsFromEvents(events.reverse(), bundle)).toEqual([local]);
});

test('events carry what another device needs to replay them', async () => {
  await completeLesson(lesson, bundle, evening);
  const events = await db.events.toArray();
  expect(events.map((e) => e.type).sort()).toEqual(['card_added', 'lesson_completed']);
  for (const e of events)
    expect(e).toMatchObject({ contentVersion: 'v1', localDay: '2026-12-22', synced: 0 });
});

test('questions skipped on a second device do not hide earlier answers', () => {
  const saved = (clientTs: string, best_learning: string) =>
    ({ type: 'profile_saved', clientTs, payload: { best_learning } }) as AppEvent;
  const first = saved('2026-12-22T08:00:00.000Z', 'на практиці');
  const skipped = saved('2026-12-23T08:00:00.000Z', '');
  expect(latestProfile([skipped, first])).toEqual({ best_learning: 'на практиці' });
  expect(latestProfile([skipped])).toEqual({ best_learning: '' } as ProfileAnswers);
});

test('progress saved by the first published version survives the upgrade', async () => {
  db.close();
  await Dexie.delete('ai-ladder');
  const old = new Dexie('ai-ladder');
  old.version(1).stores({ events: 'id, synced, type', cards: 'id' });
  const base = { localDay: '2026-12-22', contentVersion: 'v0', synced: 0 };
  const state = { ...createEmptyCard(at(22, 8)), reps: 1, due: at(25, 8), last_review: at(22, 9) };
  await old.table('events').bulkAdd([
    {
      ...base,
      id: 'e1',
      type: 'card_added',
      clientTs: at(22, 8).toISOString(),
      payload: { cardId: 'c1' },
    },
    {
      ...base,
      id: 'e2',
      type: 'card_reviewed',
      clientTs: at(22, 9).toISOString(),
      payload: { cardId: 'c1', rating: Rating.Good, state },
    },
  ]);
  await old.table('cards').add({ ...lesson.cards[0], source: 'lesson', fsrs: state });
  old.close();

  await db.open();
  expect(await db.events.count()).toBe(2);
  expect((await onlyCard()).fsrs).toEqual(state);
});
