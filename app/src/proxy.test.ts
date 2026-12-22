import { afterEach, expect, test, vi } from 'vitest';
import { onRequest } from '../functions/api/[[path]]';

afterEach(() => vi.unstubAllGlobals());

test('the proxy keeps the path, method and headers, and does not follow redirects', async () => {
  const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response()));
  vi.stubGlobal('fetch', upstream);
  const request = new Request('https://app.example/api/sync?cursor=5', {
    method: 'POST',
    headers: { 'X-Test': '1' },
    body: '{}',
  });
  await onRequest({ request, env: { API_ORIGIN: 'https://server.example' } });

  const { headers, body, method, redirect } = request;
  expect(redirect).toBe('follow');
  expect(upstream).toHaveBeenCalledWith('https://server.example/api/sync?cursor=5', {
    method,
    headers,
    body,
    redirect: 'manual',
  });
});
