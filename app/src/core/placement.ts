import type { Placement, PlacementQuestion } from '@ai-ladder/tools/bundle';
import type { Progress } from './progress';

/** Questions that can still save a lesson: those about finished lessons are left out. */
export const placementQuestions = (placement: Placement, progress: Progress) =>
  placement.questions.filter((q) => q.lessons.some((id) => !progress.done.has(id)));

/** One mistake is enough to keep a lesson: skipping a gap costs more than 15 minutes of reading. */
export function knownLessons(asked: PlacementQuestion[], right: Set<string>, progress: Progress) {
  const all = [...new Set(asked.flatMap((q) => q.lessons))].filter((id) => !progress.done.has(id));
  return all.filter((id) =>
    asked.every((q) => !q.lessons.includes(id) || right.has(q.question.id)),
  );
}
