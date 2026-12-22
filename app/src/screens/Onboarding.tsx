import type { Bundle } from '@ai-ladder/tools/bundle';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { ProfileAnswers } from '../core/events';
import { db, saveProfile } from '../core/store';
import { SignIn, SignInProblem } from '../ui/Account';
import { syncNow, useSync } from '../ui/sync';

const QUESTIONS: { key: keyof ProfileAnswers; label: string; hint: string }[] = [
  {
    key: 'best_learning',
    label: 'Як ви найкраще вчилися раніше?',
    hint: 'Згадайте тему, яку засвоїли по-справжньому: що саме спрацювало?',
  },
  { key: 'repels', label: 'Що відштовхує вас від навчання?', hint: 'Через що ви кидали курси?' },
  {
    key: 'feedback',
    label: 'Який зворотний зв’язок для вас комфортний?',
    hint: 'Прямий, м’який, з цифрами?',
  },
  {
    key: 'work_style',
    label: 'Як би ви самі описали свій стиль роботи?',
    hint: 'Своїми словами, правильної відповіді немає.',
  },
  {
    key: 'best_time',
    label: 'Коли голова працює найкраще?',
    hint: 'Наприклад: вранці, до 9:00. Тоді й приходитиме нагадування.',
  },
];

export function ProfileForm({
  bundle,
  initial,
  submitLabel,
  onSaved,
}: {
  bundle: Bundle;
  initial?: ProfileAnswers;
  submitLabel: string;
  onSaved?: () => void;
}) {
  const [answers, setAnswers] = useState<ProfileAnswers>(
    initial ?? { best_learning: '', repels: '', feedback: '', work_style: '', best_time: '' },
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Progress lives only on this device for now: ask the browser not to evict it.
        void navigator.storage?.persist?.();
        void saveProfile(answers, bundle).then(onSaved);
      }}
    >
      {QUESTIONS.map((q) => (
        <label key={q.key} className="field">
          <span>{q.label}</span>
          <span className="muted small">{q.hint}</span>
          <textarea
            rows={2}
            value={answers[q.key]}
            onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })}
          />
        </label>
      ))}
      <button type="submit" className="btn primary wide">
        {submitLabel}
      </button>
    </form>
  );
}

export function Onboarding({ bundle, signIn }: { bundle: Bundle; signIn?: string }) {
  const { state, at } = useSync();
  const account = useLiveQuery(() => db.account.get('account'));
  // Back from Google: the answers from the other device may be on their way.
  // Only the first time: later syncs must not replace a half-filled form.
  if (signIn === 'signed-in' && state === 'syncing' && !at) {
    return (
      <main className="center">
        <p role="status">Завантажуємо ваш прогрес…</p>
      </main>
    );
  }
  return (
    <main>
      <h1>Вітаю!</h1>
      <p>
        15 хвилин на день: урок, тест і повторення. Спершу п’ять коротких питань, щоб пояснення
        підходили саме вам. Будь-яке можна пропустити й змінити пізніше.
      </p>
      <SignInProblem result={signIn} />
      {account && state !== 'expired' ? (
        <section className="card" aria-label="Акаунт">
          <p role="status">
            {state === 'failed'
              ? `Ви увійшли як ${account.email}, але зараз немає зв’язку із сервером.`
              : `Ви увійшли як ${account.email}. В акаунті ще немає прогресу. Якщо він на іншому пристрої, увійдіть і там. Якщо ні, починайте тут.`}
          </p>
          <button
            type="button"
            className="btn wide"
            disabled={state === 'syncing'}
            onClick={() => void syncNow()}
          >
            Перевірити ще раз
          </button>
        </section>
      ) : (
        <p>
          Уже вчитеся на іншому пристрої? <SignIn>Увійдіть</SignIn>, і питання не знадобляться.
        </p>
      )}
      <ProfileForm bundle={bundle} submitLabel="Почати" />
    </main>
  );
}
