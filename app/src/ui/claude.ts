import type { BundleLab } from '@ai-ladder/tools/bundle';

/**
 * Opens Claude with a question. The text also goes to the clipboard: prefilling through the URL is
 * not a documented contract, so pasting has to keep working if it stops.
 */
export function askClaude(prompt: string) {
  void navigator.clipboard?.writeText(prompt).catch(() => undefined);
  window.open(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, '_blank', 'noopener');
}

export const termQuestion = (term: string, lesson?: string) =>
  `Поясни термін «${term}»${lesson ? ` у контексті уроку «${lesson}»` : ''}. Я senior Go-розробник, вивчаю LLM-інфраструктуру. Українською, з англійськими термінами, з першопринципів.`;

export const labReviewRequest = ({ kind, title, id }: BundleLab) =>
  `Перевір ${kind === 'boss' ? 'мій проєкт етапу' : 'мою лабораторну'} «${title}» з AI Ladder (get_lab, id ${id}). Порівняй мої докази з кожним критерієм. Без доказу критерій не зараховуй. Якщо чогось бракує, дай підказку, а не готове рішення. Потім запиши рецензію через submit_lab_review.\n\nМої докази:\n`;

export const otherAnalogy = (lesson: string, plainText: string) =>
  `Поясни тему «${lesson}» простими словами, як людині без технічної освіти. Дай нову побутову аналогію, не цю:\n\n${plainText}\n\nНаприкінці скажи, де твоя аналогія не працює.`;
