import type { Bundle, BundleLesson } from '@ai-ladder/tools/bundle';
import type { Progress } from './progress';

export function nextLesson(bundle: Bundle, progress: Progress): BundleLesson | undefined {
  return bundle.lessons.find((l) => !progress.done.has(l.id));
}

export type LessonState = 'done' | 'next' | 'available' | 'planned';

export function lessonState(id: string, bundle: Bundle, progress: Progress): LessonState {
  if (progress.done.has(id)) return 'done';
  if (nextLesson(bundle, progress)?.id === id) return 'next';
  return bundle.lessons.some((l) => l.id === id) ? 'available' : 'planned';
}

/** Ukrainian plural: 1 день, 2 дні, 5 днів. */
export function plural(n: number, one: string, few: string, many: string): string {
  const form = new Intl.PluralRules('uk').select(n);
  return `${n} ${form === 'one' ? one : form === 'few' ? few : many}`;
}
