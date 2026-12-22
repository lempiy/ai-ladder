import type { Bundle, BundleLesson, Term } from '@ai-ladder/tools/bundle';
import { Dexie, type EntityTable } from 'dexie';
import type { Grade } from 'ts-fsrs';
import { lessonCards, review, type ReviewCard, termCard } from './cards';
import { localDay } from './day';
import type { AppEvent, EventBody, ProfileAnswers } from './events';

export const db = new Dexie('ai-ladder') as Dexie & {
  events: EntityTable<AppEvent, 'id'>;
  cards: EntityTable<ReviewCard, 'id'>;
};
db.version(1).stores({ events: 'id, synced, type', cards: 'id' });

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

/** Adds cards that do not exist yet, so finishing a lesson twice keeps the review history. */
async function addCards(cards: ReviewCard[], contentVersion: string, now: Date) {
  await db.transaction('rw', db.cards, db.events, async () => {
    const existing = await db.cards.bulkGet(cards.map((c) => c.id));
    const fresh = cards.filter((_, i) => !existing[i]);
    await db.cards.bulkAdd(fresh);
    await db.events.bulkAdd(
      fresh.map((c) =>
        event({ type: 'card_added', payload: { cardId: c.id } }, contentVersion, now),
      ),
    );
  });
}

export const addTermCard = (term: Term, bundle: Bundle, now = new Date()) =>
  addCards([termCard(term, now)], bundle.version, now);

export async function completeLesson(lesson: BundleLesson, bundle: Bundle, now = new Date()) {
  await record({ type: 'lesson_completed', payload: { lessonId: lesson.id } }, bundle.version, now);
  await addCards(lessonCards(lesson, now), bundle.version, now);
}

export async function reviewCard(
  card: ReviewCard,
  rating: Grade,
  bundle: Bundle,
  now = new Date(),
) {
  const updated = review(card, rating, now);
  await db.transaction('rw', db.cards, db.events, async () => {
    await db.cards.put(updated);
    await db.events.add(
      event(
        { type: 'card_reviewed', payload: { cardId: card.id, rating, state: updated.fsrs } },
        bundle.version,
        now,
      ),
    );
  });
}

export const saveProfile = (answers: ProfileAnswers, bundle: Bundle) =>
  record({ type: 'profile_saved', payload: answers }, bundle.version);

export function latestProfile(events: AppEvent[]): ProfileAnswers | undefined {
  return events
    .filter((e) => e.type === 'profile_saved')
    .sort((a, b) => a.clientTs.localeCompare(b.clientTs))
    .at(-1)?.payload;
}
