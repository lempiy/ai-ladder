export interface Reminder {
  /** HH:MM */
  at: string;
  /** 1 is Monday, 7 is Sunday. */
  days: number[];
  /** The day reminders start again, or empty. */
  pausedUntil: string;
}

async function call(method: string, path = '', body?: unknown) {
  const response = await fetch(`/api/reminder${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`reminder: HTTP ${response.status}`);
  return response;
}

export const canNotify = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const subscription = async () =>
  (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

/** Browsers show the question only after a tap. Returns false if the learner said no. */
export async function turnOn(publicKey: string): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false;
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made with another key of the server would be refused.
  await (await pushManager.getSubscription())?.unsubscribe();
  const created = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  await call('POST', '/devices', created);
  return true;
}

export async function turnOff() {
  const current = await subscription();
  if (!current) return;
  await call('DELETE', '/devices', current);
  await current.unsubscribe();
}

/** After signing out. The server forgets the address when the push service says it is gone. */
export async function forgetDevice() {
  if (canNotify()) await (await subscription())?.unsubscribe();
}

export const saveReminder = (reminder: Reminder) => call('PUT', '', reminder);

export const sendTest = async () =>
  ((await (await call('POST', '/test')).json()) as { sent: number }).sent;

export type ReminderState =
  | { status: 'unavailable' }
  | {
      status: 'ready';
      publicKey: string;
      reminder: Reminder;
      /** Notifications reach this device. */
      on: boolean;
      /** The learner has said no; only the browser's settings can change that. */
      blocked: boolean;
    };

export async function readReminder(): Promise<ReminderState> {
  const { publicKey, reminder } = (await (await call('GET')).json()) as {
    publicKey: string;
    reminder: Reminder;
  };
  if (!publicKey) return { status: 'unavailable' };
  const permission = canNotify() ? Notification.permission : 'default';
  const current = permission === 'granted' ? await subscription() : undefined;
  // Saving it again is harmless, and brings back a device the server has lost.
  if (current) await call('POST', '/devices', current);
  return {
    status: 'ready',
    publicKey,
    reminder,
    on: Boolean(current),
    blocked: permission === 'denied',
  };
}
