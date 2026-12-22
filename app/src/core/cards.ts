import type { BundleLesson, Term } from '@ai-ladder/tools/bundle';
import { type Card, createEmptyCard, fsrs, type Grade } from 'ts-fsrs';
import { endOfDay } from './day';

export interface ReviewCard {
  id: string;
  source: 'lesson' | 'glossary' | 'claude';
  concept: string;
  front: string;
  back: string;
  fsrs: Card;
}

export const SESSION_CARDS = 5;

// Sessions are once a day, so minute-long learning steps would never be used.
const scheduler = fsrs({ enable_short_term: false });

export const lessonCards = (lesson: BundleLesson, now: Date): ReviewCard[] =>
  lesson.cards.map((c) => ({ ...c, source: 'lesson', fsrs: createEmptyCard(now) }));

export const termCard = (term: Term, now: Date): ReviewCard => ({
  id: `term:${term.id}`,
  source: 'glossary',
  concept: term.id,
  front: `Що таке ${term.term} (${term.en})?`,
  back: term.short,
  fsrs: createEmptyCard(now),
});

export const review = (card: ReviewCard, rating: Grade, now: Date): ReviewCard => ({
  ...card,
  fsrs: scheduler.next(card.fsrs, now, rating).card,
});

/** Due any time today: a card reviewed at 21:00 must not be hidden from the next day's 8:30 session. */
export function dueCards(cards: ReviewCard[], now: Date): ReviewCard[] {
  const end = endOfDay(now);
  return cards
    .filter((c) => c.fsrs.due <= end)
    .sort((a, b) => a.fsrs.due.getTime() - b.fsrs.due.getTime());
}
