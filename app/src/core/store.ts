import type { Bundle, BundleLesson, Term } from '@ai-ladder/tools/bundle';
import { Dexie, type EntityTable } from 'dexie';
import type { Grade } from 'ts-fsrs';
import { review, type ReviewCard, termCardId } from './cards';
import { localDay } from './day';
import {
  type AppEvent,
  type EventBody,
  inOrder,
  type PlacementResult,
  type ProfileAnswers,
} from './events';

/** Who the events on this device belong to, and how far it has read the server's log. */
export interface Account {
  id: 'account';
  userId: string;
  email: string;
  cursor: number;
}

export const db = new Dexie('ai-ladder') as Dexie & {
  events: EntityTable<AppEvent, 'id'>;
  account: EntityTable<Account, 'id'>;
};
db.version(1).stores({ events: 'id, synced, type', cards: 'id' });
// Cards are computed from events now, and every stored card has its events.
db.version(2).stores({ cards: null, account: 'id' });

function event(body: EventBody, contentVersion: string, now: Date): AppEvent {
  return {
    ...body,
    id: crypto.randomUUID(),
    clientTs: now.toISOString(),
    localDay: localDay(now),
    contentVersion,
    synced: 0,
  };
}

export async function record(body: EventBody, contentVersion: string, now = new Date()) {
  await db.events.add(event(body, contentVersion, now));
}

/** Adds cards that do not exist yet, so finishing a lesson twice does not repeat them in the log. */
async function addCards(ids: string[], contentVersion: string, now: Date) {
  await db.transaction('rw', db.events, async () => {
    const added = await db.events.where('type').equals('card_added').toArray();
    const known = new Set(added.map((e) => e.type === 'card_added' && e.payload.cardId));
    await db.events.bulkAdd(
      ids
        .filter((id) => !known.has(id))
        .map((cardId) => event({ type: 'card_added', payload: { cardId } }, contentVersion, now)),
    );
  });
}

export const addTermCard = (term: Term, bundle: Bundle, now = new Date()) =>
  addCards([termCardId(term.id)], bundle.version, now);

/** What is known skips the lesson but not the reviews. */
export async function completePlacement(result: PlacementResult, bundle: Bundle, now = new Date()) {
  await record({ type: 'placement_completed', payload: result }, bundle.version, now);
  const known = bundle.lessons.filter((l) => result.known.includes(l.id));
  await addCards(
    known.flatMap((l) => l.cards.map((c) => c.id)),
    bundle.version,
    now,
  );
}

export async function completeLesson(lesson: BundleLesson, bundle: Bundle, now = new Date()) {
  await record({ type: 'lesson_completed', payload: { lessonId: lesson.id } }, bundle.version, now);
  await addCards(
    lesson.cards.map((c) => c.id),
    bundle.version,
    now,
  );
}

export const reviewCard = (card: ReviewCard, rating: Grade, bundle: Bundle, now = new Date()) =>
  record(
    {
      type: 'card_reviewed',
      payload: { cardId: card.id, rating, state: review(card, rating, now).fsrs },
    },
    bundle.version,
    now,
  );

/** Only for cards from Claude: the others belong to the lessons. */
export const removeCard = (card: ReviewCard, bundle: Bundle) =>
  record({ type: 'card_removed', payload: { cardId: card.id } }, bundle.version);

export const saveProfile = (answers: ProfileAnswers, bundle: Bundle) =>
  record({ type: 'profile_saved', payload: answers }, bundle.version);

/** Skipping the questions on a second device must not hide the answers from the first one. */
export function latestProfile(events: AppEvent[]): ProfileAnswers | undefined {
  const saved = inOrder(events).flatMap((e) => (e.type === 'profile_saved' ? [e.payload] : []));
  return saved.findLast((p) => Object.values(p).some((text) => text.trim())) ?? saved.at(-1);
}
