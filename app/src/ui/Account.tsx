import { useLiveQuery } from 'dexie-react-hooks';
import { type ReactNode, useState } from 'react';
import { plural } from '../core/session';
import { db } from '../core/store';
import { signOut, useSync } from './sync';

const PROBLEMS: Record<string, string> = {
  denied: 'Цей акаунт Google не має доступу. Спробуйте інший.',
  failed: 'Не вдалося увійти. Спробуйте ще раз.',
};

export const SignIn = ({ children, button }: { children: ReactNode; button?: boolean }) => (
  <a className={button ? 'btn primary wide' : undefined} href="/api/auth/login">
    {children}
  </a>
);

/** The server returns from Google to #/profile/<result>. */
export const SignInProblem = ({ result = '' }: { result?: string }) =>
  Object.hasOwn(PROBLEMS, result) ? (
    <p className="verdict wrong" role="alert">
      {PROBLEMS[result]}
    </p>
  ) : null;

export function AccountSection({ signIn }: { signIn?: string }) {
  const { state, at } = useSync();
  const account = useLiveQuery(() => db.account.get('account'));
  // Undefined until counted: do not claim that everything is sent before that.
  const waiting = useLiveQuery(() => db.events.where('synced').equals(0).count());
  const [leaving, setLeaving] = useState<'no' | 'now' | 'failed'>('no');

  const leave = () => {
    setLeaving('now');
    signOut().catch((error: unknown) => {
      console.warn('sign out', error);
      setLeaving('failed');
    });
  };
  const queue = waiting
    ? `Чекає на відправку: ${plural(waiting, 'запис', 'записи', 'записів')}.`
    : '';

  return (
    <section className="card" aria-labelledby="account-title">
      <h2 id="account-title">Синхронізація</h2>
      <SignInProblem result={signIn} />
      {!account ? (
        <>
          <p>
            Прогрес зберігається лише на цьому пристрої: очищення даних сайту його видалить.
            Увійдіть, щоб бачити його на телефоні й на комп’ютері.
          </p>
          <SignIn button>Увійти через Google</SignIn>
        </>
      ) : state === 'expired' ? (
        <>
          <p>Сесія закінчилася. Прогрес на місці, але не синхронізується. {queue}</p>
          <SignIn button>Увійти знову</SignIn>
        </>
      ) : (
        <>
          <p role="status">
            {state === 'other-account'
              ? `На цьому пристрої прогрес акаунта ${account.email}, а ви увійшли в інший. Вийдіть і увійдіть у ${account.email}.`
              : state === 'failed'
                ? `Немає зв’язку із сервером. Прогрес збережено на пристрої, спробуємо ще раз. ${queue}`
                : state === 'syncing' || waiting !== 0
                  ? `Синхронізуємо… ${queue}`
                  : `Усе синхронізовано${at ? ` о ${at.toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' })}` : ''}.`}
          </p>
          <p className="muted small">
            {account.email}. Після виходу прогрес зникне з цього пристрою, але лишиться в акаунті.
          </p>
          <button type="button" className="btn wide" disabled={leaving === 'now'} onClick={leave}>
            Вийти
          </button>
          {leaving === 'failed' && (
            <p role="alert">Не вдалося вийти: потрібен інтернет, щоб зберегти останній прогрес.</p>
          )}
        </>
      )}
    </section>
  );
}
