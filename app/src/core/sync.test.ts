import 'fake-indexeddb/auto';
import type { Bundle } from '@ai-ladder/tools/bundle';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { localDay } from './day';
import type { AppEvent } from './events';
import { computeProgress } from './progress';
import { db, record } from './store';
import { signOut, sync } from './sync';

/** The server's contract in memory: ids are unique, and the cursor is a position in the log. */
class Server {
  user: { id: string; email: string } | null = { id: 'u1', email: 'a@example.com' };
  log: Omit<AppEvent, 'synced'>[] = [];
  /** Handles the request but loses the answer. */
  loseAnswersTo = '';
  requests: string[] = [];
  pageSize = 2;

  fetch = (path: string, init?: RequestInit): Promise<Response> => {
    this.requests.push(path);
    const url = new URL(path, 'http://x');
    const answer = this.handle(url, init);
    if (this.loseAnswersTo && path.startsWith(this.loseAnswersTo))
      return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(answer);
  };

  private handle(url: URL, init?: RequestInit): Response {
    if (url.pathname === '/api/me') return Response.json({ user: this.user });
    if (!this.user) return new Response('', { status: 401 });
    if (url.pathname === '/api/auth/logout') {
      this.user = null;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/events') {
      const { events } = JSON.parse(init?.body as string) as { events: AppEvent[] };
      expect(events.length).toBeLessThanOrEqual(100);
      for (const e of events) if (!this.log.some((l) => l.id === e.id)) this.log.push(e);
      return new Response(null, { status: 204 });
    }
    const cursor = Number(url.searchParams.get('cursor'));
    const events = this.log.slice(cursor, cursor + this.pageSize);
    return Response.json({
      events,
      cursor: cursor + events.length,
      more: events.length === this.pageSize,
    });
  }
}

const { version } = { version: 'v1' } as Bundle;
const finish = (lessonId: string) =>
  record({ type: 'lesson_completed', payload: { lessonId } }, version);
const waiting = () => db.events.where('synced').equals(0).count();
const xp = async () => computeProgress(await db.events.toArray(), localDay(new Date())).xp;

let server: Server;
beforeEach(async () => {
  server = new Server();
  vi.stubGlobal('fetch', server.fetch);
  await Promise.all([db.events.clear(), db.account.clear()]);
});
afterEach(() => vi.unstubAllGlobals());

const fromPhone = (id: string, lessonId: string) =>
  ({
    id,
    type: 'lesson_completed',
    payload: { lessonId },
    clientTs: '2026-12-22T08:00:00.000Z',
    localDay: '2026-12-22',
    contentVersion: 'v1',
  }) as const;

test('sends local progress and brings the rest, page by page', async () => {
  server.log = ['1', '2', '3', '4', '5'].map((n) => fromPhone(`p${n}`, `l${n}`));
  await finish('l6');
  expect(await sync()).toBe('synced');
  expect(await waiting()).toBe(0);
  expect(server.log).toHaveLength(6);
  expect(await xp()).toBe(60);

  server.requests = [];
  expect(await sync()).toBe('synced');
  expect(server.requests).toEqual(['/api/me', '/api/sync?cursor=6']);
});

test('a lost answer does not duplicate progress', async () => {
  await finish('l1');
  server.loseAnswersTo = '/api/events';
  await expect(sync()).rejects.toThrow('Failed to fetch');
  expect(await waiting()).toBe(1);
  expect(server.log).toHaveLength(1);

  server.loseAnswersTo = '';
  await sync();
  expect(await waiting()).toBe(0);
  expect(server.log).toHaveLength(1);
  expect(await xp()).toBe(10);
});

test('sends a long offline queue in batches', async () => {
  for (let i = 0; i < 250; i++) await finish(`l${i}`);
  server.pageSize = 500;
  await sync();
  expect(server.log).toHaveLength(250);
  expect(server.requests.filter((r) => r === '/api/events')).toHaveLength(3);
});

test('does nothing for people who have not signed in', async () => {
  server.user = null;
  await finish('l1');
  expect(await sync()).toBe('anonymous');
  expect(await waiting()).toBe(1);
});

test('an expired session keeps everything on the device', async () => {
  await finish('l1');
  await sync();
  await finish('l2');
  server.user = null;
  expect(await sync()).toBe('expired');
  expect(await db.events.count()).toBe(2);
});

test('never mixes the progress of two accounts', async () => {
  await finish('l1');
  await sync();
  await finish('l2');
  server.user = { id: 'u2', email: 'b@example.com' };
  server.log = [];
  expect(await sync()).toBe('other-account');
  expect(server.log).toHaveLength(0);

  await signOut();
  expect(await db.events.count()).toBe(2);
});

test('signing out sends the rest first, then clears the device', async () => {
  await finish('l1');
  await signOut();
  expect(server.log).toHaveLength(1);
  expect(server.user).toBeNull();
  expect(await db.events.count()).toBe(0);
  expect(await db.account.count()).toBe(0);
});

test('signing out without a connection loses nothing', async () => {
  await sync();
  await finish('l1');
  server.loseAnswersTo = '/api';
  await expect(signOut()).rejects.toThrow();
  expect(await waiting()).toBe(1);
});
