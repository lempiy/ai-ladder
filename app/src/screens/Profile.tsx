import { useState } from 'react';
import { latestProfile } from '../core/store';
import { useApp } from '../ui/context';
import { InstallSection } from '../ui/InstallCard';
import { ProfileForm } from './Onboarding';

export function Profile() {
  const { bundle, events, progress, termName } = useApp();
  const [saved, setSaved] = useState(false);
  const weak = [...progress.weak].map(termName);
  return (
    <main>
      <h1>Профіль</h1>
      <p>Слабкі концепти: {weak.length ? weak.join(', ') : 'поки немає'}.</p>
      <ProfileForm
        bundle={bundle}
        initial={latestProfile(events)}
        submitLabel="Зберегти"
        onSaved={() => setSaved(true)}
      />
      <p role="status">{saved && 'Збережено.'}</p>
      <InstallSection />
      <p className="muted small">
        Прогрес поки зберігається лише на цьому пристрої: очищення даних сайту його видалить. Версія
        контенту: {bundle.version}.
      </p>
    </main>
  );
}
