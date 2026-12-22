import type { AppEvent } from './events';
import { db } from './store';

/** Fits the server's body limit even if every payload is as large as the server allows. */
const BATCH = 100;

export type SyncResult = 'synced' | 'anonymous' | 'expired' | 'other-account';

async function call(path: string, body?: unknown): Promise<Response> {
  const response = await fetch(
    path,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response;
}

/**
 * Sends new events and fetches the ones from other devices. Any step may fail and be repeated:
 * the server ignores events it already has, and the cursor moves together with the saved events.
 */
export async function sync(): Promise<SyncResult> {
  const { user } = (await (await call('/api/me')).json()) as {
    user: { id: string; email: string } | null;
  };
  let account = await db.account.get('account');
  if (!user) return account ? 'expired' : 'anonymous';
  // Never mix two people's progress on a shared device.
  if (account && account.userId !== user.id) return 'other-account';
  if (!account) {
    account = { id: 'account', userId: user.id, email: user.email, cursor: 0 };
    await db.account.put(account);
  }

  for (;;) {
    const events = await db.events.where('synced').equals(0).limit(BATCH).toArray();
    if (events.length === 0) break;
    await call('/api/events', { events });
    const ids = events.map((e) => e.id);
    await db.events.where('id').anyOf(ids).modify({ synced: 1 });
  }

  let { cursor } = account;
  for (let more = true; more;) {
    const page = (await (await call(`/api/sync?cursor=${cursor}`)).json()) as {
      events: Omit<AppEvent, 'synced'>[];
      cursor: number;
      more: boolean;
    };
    ({ cursor, more } = page);
    await db.transaction('rw', db.events, db.account, async () => {
      await db.events.bulkPut(page.events.map((e) => ({ ...e, synced: 1 }) as AppEvent));
      await db.account.update('account', { cursor });
    });
  }
  return 'synced';
}

/** Removes the progress from this device, but only once the server has all of it. */
export async function signOut() {
  const result = await sync();
  await call('/api/auth/logout', {});
  if (result !== 'synced') return;
  await db.transaction('rw', db.events, db.account, async () => {
    if (await db.events.where('synced').equals(0).count()) throw new Error('unsynced events');
    await db.events.clear();
    await db.account.clear();
  });
}
