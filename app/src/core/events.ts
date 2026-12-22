import type { Card } from 'ts-fsrs';

export type Answer = number | number[];

export interface ProfileAnswers {
  best_learning: string;
  repels: string;
  feedback: string;
  work_style: string;
  best_time: string;
}

/** Everything that changes progress. The log is append-only; the server will replay the same events. */
export type EventBody =
  | { type: 'lesson_completed'; payload: { lessonId: string } }
  | { type: 'quiz_answered'; payload: QuizAnswer }
  | { type: 'quiz_completed'; payload: { lessonId: string; correct: number; total: number } }
  | { type: 'card_added'; payload: { cardId: string } }
  | { type: 'card_reviewed'; payload: { cardId: string; rating: number; state: Card } }
  | { type: 'profile_saved'; payload: ProfileAnswers };

export interface QuizAnswer {
  lessonId: string;
  questionId: string;
  /** Raw answer, so the server can grade it against the same content version. */
  answer: Answer;
  correct: boolean;
  concepts: string[];
}

export type AppEvent = EventBody & {
  id: string;
  clientTs: string;
  localDay: string;
  contentVersion: string;
  /** 0 until the server has it. A number, because IndexedDB cannot index booleans. */
  synced: 0 | 1;
};

/** By the time on the device. Timestamps are all in the format of toISOString, so text order works. */
export const inOrder = (events: AppEvent[]) =>
  [...events].sort((a, b) => (a.clientTs < b.clientTs ? -1 : a.clientTs > b.clientTs ? 1 : 0));
