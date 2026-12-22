import { useState } from 'react';
import { isInstalled, useInstall } from './install';

const DISMISSED = 'install-dismissed';

/** On Home, while the browser offers to install and the learner has not said no. */
export function InstallCard() {
  const install = useInstall();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) !== null);
  if (!install || dismissed) return null;
  return (
    <section className="card" aria-labelledby="install-title">
      <h2 id="install-title">Встановіть застосунок</h2>
      <p>Іконка на головному екрані, без рядка адреси. Уроки працюють і без інтернету.</p>
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() => {
            localStorage.setItem(DISMISSED, '1');
            setDismissed(true);
          }}
        >
          Не зараз
        </button>
        <button type="button" className="btn primary" onClick={install}>
          Встановити
        </button>
      </div>
    </section>
  );
}

/** In Profile, always available until the app is installed. */
export function InstallSection() {
  const install = useInstall();
  if (isInstalled()) return null;
  return (
    <section aria-labelledby="install-title">
      <h2 id="install-title">Встановлення</h2>
      {install ? (
        <button type="button" className="btn wide" onClick={install}>
          Встановити застосунок
        </button>
      ) : (
        <p className="muted small">
          Якщо застосунок ще не встановлено: в Android відкрийте меню Chrome ⋮ і виберіть «Додати на
          головний екран», на iPhone — «Поділитися» в Safari, потім «На початковий екран».
        </p>
      )}
    </section>
  );
}
