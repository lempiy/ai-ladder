/* Part of the service worker: shows reminders from the server (server/internal/reminder). */

const show = (title, options) =>
  self.registration.showNotification(title, {
    icon: '/icon-192.png',
    lang: 'uk',
    // A new reminder replaces the old one.
    tag: 'reminder',
    ...options,
  });

self.addEventListener('push', (event) => {
  const { title, body, url } = event.data.json();
  event.waitUntil(
    show(title, {
      body,
      data: { url },
      actions: [
        { action: 'start', title: 'Почати' },
        { action: 'snooze', title: 'Відкласти на годину' },
      ],
    }),
  );
});

async function snooze(url) {
  const response = await fetch('/api/reminder/snooze', { method: 'POST' }).catch(() => undefined);
  if (response?.ok) return;
  await show('Не вдалося відкласти', { body: 'Натисніть, щоб відкрити заняття.', data: { url } });
}

async function open(url) {
  const [window] = await self.clients.matchAll({ type: 'window' });
  if (!window) return self.clients.openWindow(url);
  await window.focus();
  await window.navigate(url);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';
  event.waitUntil(event.action === 'snooze' ? snooze(url) : open(url));
});

// The browser has replaced its address: without the new one reminders would stop.
self.addEventListener('pushsubscriptionchange', (event) => {
  const save = async () => {
    const subscription =
      event.newSubscription ??
      (await self.registration.pushManager.subscribe(event.oldSubscription.options));
    await fetch('/api/reminder/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subscription),
    });
  };
  event.waitUntil(save());
});
