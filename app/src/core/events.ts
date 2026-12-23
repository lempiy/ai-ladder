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
  | { type: 'card_removed'; payload: { cardId: string } }
  | { type: 'profile_saved'; payload: ProfileAnswers }
  | { type: 'placement_completed'; payload: PlacementResult }
  | ClaudeNote;

/** Written only by the server, when Claude calls a tool. The server rejects these from the app. */
export type ClaudeNote =
  | {
      type: 'card_created';
      payload: { cardId: string; concept: string; front: string; back: string; note: string };
    }
  | { type: 'weak_concept_marked'; payload: { concept: string; reason: string } }
  | { type: 'question_logged'; payload: LoggedQuestion }
  | { type: 'lab_reviewed'; payload: LabReview };

export interface LabReview {
  labId: string;
  verdict: 'passed' | 'needs_work';
  scores: { criterion: string; met: boolean; comment: string }[];
  feedback: string;
  /** What Claude based the verdict on, in the learner's words or numbers. */
  quote: string;
  /** What the lab was worth when it was reviewed. Earned once, with the first pass. */
  xp: number;
}

export interface LoggedQuestion {
  question: string;
  answer: string;
  concepts: string[];
}

export interface PlacementResult {
  phase: number;
  /** Raw answers, as in QuizAnswer. They earn no XP and make nothing weak: it is not learned yet. */
  answers: { questionId: string; answer: Answer | null; correct: boolean }[];
  /** Lessons the learner agreed to skip. Only their cards are left. */
  known: string[];
}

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
