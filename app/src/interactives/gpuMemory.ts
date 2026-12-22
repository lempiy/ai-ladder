/** Llama 3 8B, from its config.json. Sizes are decimal GB, as GPU vendors count them. */
export const MODEL = {
  name: 'Llama 3 8B',
  params: 8_030_261_248,
  layers: 32,
  kvHeads: 8,
  headSize: 128,
  maxContext: 8192,
} as const;

export const GPU_SIZES_GB = [24, 48, 80] as const;

export const WEIGHT_BYTES = { FP16: 2, FP8: 1, INT4: 0.5 } as const;
export type Precision = keyof typeof WEIGHT_BYTES;

/** Share of the card left for buffers and everything else. A simplification, stated in the UI. */
export const RESERVED = 0.1;

/** K and V, both stored in FP16. */
export const KV_BYTES_PER_TOKEN = 2 * MODEL.layers * MODEL.kvHeads * MODEL.headSize * 2;

export function gpuMemory(input: {
  gpuGb: number;
  precision: Precision;
  context: number;
  requests: number;
}) {
  const weights = (MODEL.params * WEIGHT_BYTES[input.precision]) / 1e9;
  const reserved = input.gpuGb * RESERVED;
  const perRequest = (KV_BYTES_PER_TOKEN * input.context) / 1e9;
  const kv = perRequest * input.requests;
  const room = input.gpuGb - weights - reserved;
  return {
    weights,
    reserved,
    kv,
    free: room - kv,
    maxRequests: Math.max(0, Math.floor(room / perRequest)),
    fits: kv <= room,
  };
}
