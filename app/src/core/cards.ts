import type { Bundle, Term } from '@ai-ladder/tools/bundle';
import { type Card, createEmptyCard, fsrs, type Grade } from 'ts-fsrs';
import { endOfDay } from './day';
import { type AppEvent, inOrder } from './events';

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

type CardContent = Omit<ReviewCard, 'fsrs'>;

export const termCardId = (termId: string) => `term:${termId}`;

const termCard = (term: Term): CardContent => ({
  id: termCardId(term.id),
  source: 'glossary',
  concept: term.id,
  front: `Що таке ${term.term} (${term.en})?`,
  back: term.short,
});

/**
 * Cards come from the log, so devices with the same events have the same cards. Of two reviews of
 * one card, the later one wins. Text comes from the current content; removed cards disappear.
 */
export function cardsFromEvents(events: AppEvent[], bundle: Bundle): ReviewCard[] {
  const state = new Map<string, Card>();
  const created = new Map<string, CardContent>();
  for (const e of inOrder(events)) {
    if (e.type === 'card_added' || e.type === 'card_created') {
      if (!state.has(e.payload.cardId))
        state.set(e.payload.cardId, createEmptyCard(new Date(e.clientTs)));
      if (e.type === 'card_created') {
        const { cardId, concept, front, back } = e.payload;
        created.set(cardId, { id: cardId, source: 'claude', concept, front, back });
      }
    } else if (e.type === 'card_reviewed') {
      state.set(e.payload.cardId, withDates(e.payload.state));
    } else if (e.type === 'card_removed') {
      created.delete(e.payload.cardId);
    }
  }
  const content: CardContent[] = [
    ...bundle.lessons.flatMap((l) => l.cards.map((c) => ({ ...c, source: 'lesson' as const }))),
    ...bundle.glossary.map(termCard),
    ...created.values(),
  ];
  return content.flatMap((c) => {
    const fsrs = state.get(c.id);
    return fsrs ? [{ ...c, fsrs }] : [];
  });
}

/** Events from the server went through JSON, which turns dates into strings. */
const withDates = (card: Card): Card => ({
  ...card,
  due: new Date(card.due),
  last_review: card.last_review && new Date(card.last_review),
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
