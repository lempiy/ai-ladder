import { useRegisterSW } from 'virtual:pwa-register/react';

/** Asks before reloading, so an update never interrupts a test. */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div className="banner" role="status">
      <span>Є нова версія.</span>
      <button type="button" className="btn" onClick={() => void updateServiceWorker(true)}>
        Оновити
      </button>
    </div>
  );
}
