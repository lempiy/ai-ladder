import type { Question } from '@ai-ladder/tools/bundle';
import type { Answer } from './events';

const HARDER_AFTER = 3;

/** The five main questions. After three perfect tests in a row, easy ones give way to hard reserves. */
export function pickQuestions(bank: Question[], perfectRun: number): Question[] {
  const main = bank.filter((q) => !q.reserve);
  if (perfectRun < HARDER_AFTER) return main;
  const hard = bank.filter((q) => q.reserve && q.difficulty === 3);
  return main.map((q) => (q.difficulty === 1 ? (hard.shift() ?? q) : q));
}

/** One more question on a concept the learner keeps failing, if the bank still has one. */
export function extraQuestion(
  bank: Question[],
  asked: Question[],
  weak: Set<string>,
): Question | undefined {
  return bank.find((q) => q.reserve && !asked.includes(q) && q.concepts.some((c) => weak.has(c)));
}

export function isCorrect(q: Question, answer: Answer): boolean {
  if (q.type === 'numeric') {
    // The epsilon keeps 1.85 inside 1.8 ± 0.05 despite binary rounding.
    return typeof answer === 'number' && Math.abs(answer - q.answer) <= q.tolerance + 1e-9;
  }
  if (typeof q.answer === 'number') return answer === q.answer;
  if (!Array.isArray(answer) || answer.length !== q.answer.length) return false;
  if (q.type === 'order') return q.answer.every((v, i) => answer[i] === v);
  return q.answer.every((v) => answer.includes(v));
}

/** Option indexes in random order. Authors list the right answer first, so order must never leak it. */
export function shuffled(length: number, random: () => number = Math.random): number[] {
  const order = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  return order;
}

/** Accepts the decimal comma, which Ukrainian keyboards produce. */
export function parseNumber(text: string): number | undefined {
  const clean = text.replace(/[\s\u00a0]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : undefined;
}
