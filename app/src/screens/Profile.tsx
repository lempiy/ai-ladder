import { useState } from 'react';
import { latestProfile } from '../core/store';
import { useApp } from '../ui/context';
import { AccountSection } from '../ui/Account';
import { ClaudeSection } from '../ui/ClaudeSection';
import { InstallSection } from '../ui/InstallCard';
import { ReminderSection } from '../ui/ReminderSection';
import { ProfileForm } from './Onboarding';

export function Profile({ signIn }: { signIn?: string }) {
  const { bundle, events, progress, termName } = useApp();
  const [saved, setSaved] = useState(false);
  const profile = latestProfile(events);
  const weak = [...progress.weak].map(termName);
  return (
    <main>
      <h1>Профіль</h1>
      <p>Слабкі концепти: {weak.length ? weak.join(', ') : 'поки немає'}.</p>
      <AccountSection signIn={signIn} />
      <ReminderSection />
      <ClaudeSection />
      <h2>Про вас</h2>
      <ProfileForm
        // Answers can arrive from another device while the page is open.
        key={JSON.stringify(profile)}
        bundle={bundle}
        initial={profile}
        submitLabel="Зберегти"
        onSaved={() => setSaved(true)}
      />
      <p role="status">{saved && 'Збережено.'}</p>
      <InstallSection />
      <p className="muted small">Версія контенту: {bundle.version}.</p>
    </main>
  );
}
