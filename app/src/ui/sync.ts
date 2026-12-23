import { liveQuery } from 'dexie';
import { useSyncExternalStore } from 'react';
import { forgetDevice } from '../core/reminder';
import { db } from '../core/store';
import { signOut as signOutNow, sync, type SyncResult } from '../core/sync';

export interface SyncStatus {
  state: 'syncing' | 'failed' | SyncResult;
  /** When this device last had everything. */
  at?: Date;
}

const AFTER_CHANGE_MS = 1500;
const RETRY_MS = 60_000;

let status: SyncStatus = { state: 'syncing' };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function set(next: SyncStatus) {
  status = next;
  for (const notify of listeners) notify();
}

function schedule(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), ms);
}

/** One at a time across tabs: they share the database and its cursor. */
const exclusively = <T>(work: () => Promise<T>) => navigator.locks.request('sync', work);

export async function syncNow() {
  clearTimeout(timer);
  set({ ...status, state: 'syncing' });
  try {
    const state = await exclusively(sync);
    set({ state, at: state === 'synced' ? new Date() : status.at });
  } catch (error) {
    // Usually no network. The events stay in the queue.
    console.warn('sync', error);
    set({ ...status, state: 'failed' });
    if (await db.account.get('account')) schedule(RETRY_MS);
  }
}

/** Syncs at start, when the app comes back to the screen or online, and after every change. */
export function startSync() {
  void syncNow();
  window.addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow();
  });
  liveQuery(async () =>
    (await db.account.count()) ? db.events.where('synced').equals(0).count() : 0,
  ).subscribe((waiting) => {
    if (waiting) schedule(AFTER_CHANGE_MS);
  });
}

export async function signOut() {
  await exclusively(signOutNow);
  await forgetDevice().catch((error: unknown) => console.warn('reminder', error));
  // Start over with empty state instead of resetting every screen.
  window.location.replace('/');
}

export function useSync(): SyncStatus {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => status,
  );
}
