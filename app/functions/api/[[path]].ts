/**
 * Cloudflare Pages Function: passes /api/* to the server on Cloud Run. The browser sees one origin,
 * so the session cookie is first-party and CORS is not needed (docs/decisions/0002-hosting.md).
 */
export function onRequest({ request, env }: { request: Request; env: { API_ORIGIN: string } }) {
  const { pathname, search } = new URL(request.url);
  return fetch(env.API_ORIGIN + pathname + search, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    // Sign-in answers with redirects meant for the browser.
    redirect: 'manual',
  });
}
