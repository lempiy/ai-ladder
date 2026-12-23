import { useEffect, useState } from 'react';
import { readReminder, type ReminderState, turnOff, turnOn } from '../core/reminder';
import { useSync } from './sync';

export function useReminder() {
  const { state: sync } = useSync();
  const [state, setState] = useState<ReminderState | { status: 'loading' | 'failed' }>({
    status: 'loading',
  });
  const fail = (error: unknown) => {
    console.warn('reminder', error);
    setState({ status: 'failed' });
  };
  const load = () => readReminder().then(setState, fail);

  // Every finished sync, so settings from another device show up.
  useEffect(() => {
    if (sync === 'synced') readReminder().then(setState, fail);
  }, [sync]);

  const signedOut = sync === 'anonymous' || sync === 'expired' || sync === 'other-account';
  const offline = sync === 'failed' && state.status === 'loading';
  return {
    state: signedOut
      ? { status: 'signed-out' as const }
      : offline
        ? { status: 'failed' as const }
        : state,
    load,
    /** Resolves to true if notifications are on now. */
    turnOn: async () => {
      if (state.status !== 'ready') return false;
      try {
        const allowed = await turnOn(state.publicKey);
        await load();
        return allowed;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    turnOff: () => turnOff().then(load, fail),
  };
}
