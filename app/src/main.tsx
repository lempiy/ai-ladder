import '@fontsource-variable/inter/wght.css';
import './styles.css';
import type { Bundle } from '@ai-ladder/tools/bundle';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { listenForInstall } from './ui/install';
import { startSync } from './ui/sync';
import { UpdateBanner } from './ui/UpdateBanner';

listenForInstall();
startSync();

const element = document.getElementById('root');
if (!element) throw new Error('#root is missing from index.html');
const root = createRoot(element);

async function loadBundle(): Promise<Bundle> {
  const response = await fetch('/content/bundle.json');
  if (!response.ok) throw new Error(`content: HTTP ${response.status}`);
  return (await response.json()) as Bundle;
}

try {
  const bundle = await loadBundle();
  root.render(
    <StrictMode>
      <App bundle={bundle} />
      <UpdateBanner />
    </StrictMode>,
  );
} catch (error) {
  console.error(error);
  root.render(
    <main className="center">
      <h1>Не вдалося завантажити уроки</h1>
      <p>Перевірте з’єднання: інтернет потрібен лише для першого запуску.</p>
      <button type="button" className="btn primary" onClick={() => window.location.reload()}>
        Спробувати ще
      </button>
    </main>,
  );
}
