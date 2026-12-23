/** The JSON the PWA loads. The app imports these types, so a format change breaks its typecheck. */
import type {
  InteractiveId,
  Lab,
  LessonMeta,
  PlacementQuestion,
  Question,
  Roadmap,
  Term,
} from './schema';

export type { InteractiveId, PlacementQuestion, Question, Term };

export interface BundleLesson extends LessonMeta {
  /** HTML with glossary terms as <button data-term>. Built from our own Markdown, raw HTML dropped. */
  html: { main: string; plain: string };
  questions: Question[];
}

/** `html` is the task. */
export interface BundleLab extends Omit<Lab, 'task'> {
  html: string;
}

export interface Placement {
  phase: number;
  questions: PlacementQuestion[];
}

export interface Bundle {
  /** Hash of the content. Events carry it so the server can grade against the same questions. */
  version: string;
  roadmap: Roadmap;
  glossary: Term[];
  lessons: BundleLesson[];
  labs: BundleLab[];
  placements: Placement[];
}
