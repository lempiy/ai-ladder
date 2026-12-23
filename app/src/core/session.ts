import type { Bundle, BundleLab, BundleLesson } from '@ai-ladder/tools/bundle';
import type { Progress } from './progress';

/** Finished, or skipped after the placement test. */
export const isBehind = (lessonId: string, progress: Progress) =>
  progress.done.has(lessonId) || progress.known.has(lessonId);

export function nextLesson(bundle: Bundle, progress: Progress): BundleLesson | undefined {
  return bundle.lessons.find((l) => !isBehind(l.id, progress));
}

/** How many lessons are still between the learner and a lab. A boss waits for the whole phase. */
export function lessonsLeft(lab: BundleLab, bundle: Bundle, progress: Progress): number {
  const phase = bundle.roadmap.phases.find((p) => p.id === lab.phase);
  const needed =
    lab.kind === 'boss'
      ? (phase?.modules.flatMap((m) => m.lessons.map((l) => l.id)) ?? [])
      : [lab.after];
  return needed.filter((id) => !isBehind(id, progress)).length;
}

export type LessonState = 'done' | 'known' | 'next' | 'available' | 'planned';

export function lessonState(id: string, bundle: Bundle, progress: Progress): LessonState {
  if (progress.done.has(id)) return 'done';
  if (progress.known.has(id)) return 'known';
  if (nextLesson(bundle, progress)?.id === id) return 'next';
  return bundle.lessons.some((l) => l.id === id) ? 'available' : 'planned';
}

/** Ukrainian plural: 1 день, 2 дні, 5 днів. */
export function plural(n: number, one: string, few: string, many: string): string {
  const form = new Intl.PluralRules('uk').select(n);
  return `${n} ${form === 'one' ? one : form === 'few' ? few : many}`;
}
