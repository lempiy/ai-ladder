import type { InteractiveId } from '@ai-ladder/tools/bundle';
import type { ReactNode } from 'react';
import { BatchingSimulator } from './BatchingSimulator';
import { GpuMemoryCalculator } from './GpuMemoryCalculator';
import { KvCacheFill } from './KvCacheFill';

/** Every id the content may use. The type makes a missing one a typecheck error. */
const INTERACTIVES: Record<InteractiveId, ReactNode> = {
  'gpu-memory-calculator': <GpuMemoryCalculator />,
  'kv-cache-fill': <KvCacheFill />,
  'batching-simulator': <BatchingSimulator />,
};

export function Interactive({ id }: { id: InteractiveId | undefined }) {
  return id ? INTERACTIVES[id] : null;
}
