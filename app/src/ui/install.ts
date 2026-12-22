import { useSyncExternalStore } from 'react';

/** Chrome's install event. TypeScript has no type for it: it is not a web standard. */
interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

let pending: InstallEvent | undefined;
const listeners = new Set<() => void>();

function set(event: InstallEvent | undefined) {
  pending = event;
  for (const notify of listeners) notify();
}

/** Call before the first render: Chrome may fire the event while the lessons are still loading. */
export function listenForInstall() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    set(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => set(undefined));
}

/** Opens the browser's install dialog. Undefined when the browser does not offer it. */
export function useInstall(): (() => void) | undefined {
  const event = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => pending,
  );
  if (!event) return undefined;
  return () => {
    // The event works only once. Chrome sends a new one if the user declines.
    set(undefined);
    void event.prompt();
  };
}

export const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches ?? false;
