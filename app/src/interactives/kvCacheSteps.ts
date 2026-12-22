/** What a memory block holds. */
export type Block = 'weights' | 'A' | 'B' | 'C' | 'free';

export interface Step {
  title: string;
  caption: string;
  blocks: Partial<Record<Exclude<Block, 'free'>, number>>;
  queued?: string;
}

export const BLOCKS = 40;

/** Block counts are illustrative; proportions follow an 80 GB card with 16 GB of weights. */
export const STEPS: Step[] = [
  {
    title: 'Модель завантажено',
    caption: "Ваги зайняли п'яту частину карти. Це місце зайняте завжди, навіть без запитів.",
    blocks: { weights: 8 },
  },
  {
    title: 'Prefill запиту A',
    caption: 'Прийшов довгий промпт. K і V усіх його токенів лягають у кеш за один раз.',
    blocks: { weights: 8, A: 10 },
  },
  {
    title: 'Decode A, B і C',
    caption:
      'Кожен новий токен кожного запиту додає свої K і V. Кеш росте, хоча нових запитів немає.',
    blocks: { weights: 8, A: 12, B: 7, C: 5 },
  },
  {
    title: 'Кеш заповнено',
    caption:
      "Вільних блоків немає, і D чекає в черзі. Обчислення GPU при цьому можуть бути вільні: межа — пам'ять.",
    blocks: { weights: 8, A: 14, B: 10, C: 8 },
    queued: 'D',
  },
];

export function layout(step: Step): Block[] {
  const used = (Object.entries(step.blocks) as [Block, number][]).flatMap(([block, count]) =>
    Array.from({ length: count }, () => block),
  );
  return [...used, ...Array.from({ length: BLOCKS - used.length }, (): Block => 'free')];
}
