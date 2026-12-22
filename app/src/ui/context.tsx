import type { Bundle, Term } from '@ai-ladder/tools/bundle';
import { createContext, use } from 'react';
import type { ReviewCard } from '../core/cards';
import type { AppEvent } from '../core/events';
import type { Progress } from '../core/progress';

export interface AppState {
  bundle: Bundle;
  events: AppEvent[];
  cards: ReviewCard[];
  progress: Progress;
  openTerm: (id: string, anchor?: DOMRect) => void;
  termName: (id: string) => string;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = use(AppContext);
  if (!state) throw new Error('useApp outside AppContext');
  return state;
}

export const findTerm = (bundle: Bundle, id: string): Term | undefined =>
  bundle.glossary.find((t) => t.id === id);
