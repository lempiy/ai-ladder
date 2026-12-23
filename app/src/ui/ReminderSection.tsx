import { useState } from 'react';
import { localDay } from '../core/day';
import { canNotify, type Reminder, saveReminder, sendTest } from '../core/reminder';
import { useApp } from './context';
import { useReminder } from './reminder';

const DAYS = [
  ['Пн', 'понеділок'],
  ['Вт', 'вівторок'],
  ['Ср', 'середа'],
  ['Чт', 'четвер'],
  ['Пт', 'п’ятниця'],
  ['Сб', 'субота'],
  ['Нд', 'неділя'],
] as const;

/** In Profile: when to remind, and whether to do it on this device. */
export function ReminderSection() {
  const { state, turnOn, turnOff, load } = useReminder();
  if (state.status === 'unavailable') return null;
  return (
    <section className="card" aria-labelledby="reminder-title">
      <h2 id="reminder-title">Нагадування</h2>
      <p>Одне сповіщення на день. Не приходить, якщо сьогоднішню сесію вже пройдено.</p>
      {state.status === 'signed-out' ? (
        <p className="muted">Щоб увімкнути, увійдіть через Google.</p>
      ) : state.status === 'failed' ? (
        <>
          <p role="alert">Не вдалося зв’язатися із сервером. Налаштування не змінено.</p>
          <button type="button" className="btn wide" onClick={() => void load()}>
            Спробувати ще
          </button>
        </>
      ) : state.status !== 'ready' ? (
        <p className="muted">Завантажуємо…</p>
      ) : !canNotify() ? (
        <p className="muted">
          Цей браузер не приймає сповіщень. На iPhone спершу додайте застосунок на початковий екран.
        </p>
      ) : state.on ? (
        <>
          {/* Settings can arrive from another device while the page is open. */}
          <Settings key={JSON.stringify(state.reminder)} initial={state.reminder} />
          <Test />
          <p className="muted small">
            Якщо на Android сповіщення запізнюються, вимкніть для Chrome оптимізацію батареї:
            Налаштування → Застосунки → Chrome → Батарея → «Без обмежень».
          </p>
          <button type="button" className="btn wide" onClick={() => void turnOff()}>
            Вимкнути на цьому пристрої
          </button>
        </>
      ) : state.blocked ? (
        <p>
          Сповіщення заборонено. Дозвольте їх для цього сайту в налаштуваннях браузера й відкрийте
          профіль ще раз.
        </p>
      ) : (
        <button type="button" className="btn primary wide" onClick={() => void turnOn()}>
          Увімкнути на цьому пристрої
        </button>
      )}
    </section>
  );
}

function Settings({ initial }: { initial: Reminder }) {
  const [reminder, setReminder] = useState(initial);
  const [result, setResult] = useState<'' | 'saving' | 'saved' | 'failed'>('');
  const change = (part: Partial<Reminder>) => {
    setReminder({ ...reminder, ...part });
    setResult('');
  };
  const today = localDay(new Date());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setResult('saving');
        saveReminder(reminder).then(
          () => setResult('saved'),
          (error: unknown) => {
            console.warn('reminder', error);
            setResult('failed');
          },
        );
      }}
    >
      <label className="field">
        Час, за Києвом
        <input
          type="time"
          required
          value={reminder.at}
          onChange={(e) => change({ at: e.target.value })}
        />
      </label>
      <div className="days" role="group" aria-label="Дні">
        {DAYS.map(([short, name], i) => {
          const day = i + 1;
          const picked = reminder.days.includes(day);
          return (
            <button
              key={day}
              type="button"
              aria-label={`${short}, ${name}`}
              aria-pressed={picked}
              // At least one day: turning reminders off has its own button.
              disabled={picked && reminder.days.length === 1}
              onClick={() =>
                change({
                  days: picked
                    ? reminder.days.filter((d) => d !== day)
                    : [...reminder.days, day].sort(),
                })
              }
            >
              {short}
            </button>
          );
        })}
      </div>
      <label className="field">
        Пауза на відпустку, до дня
        <input
          type="date"
          min={today}
          value={reminder.pausedUntil > today ? reminder.pausedUntil : ''}
          onChange={(e) => change({ pausedUntil: e.target.value })}
        />
      </label>
      <button type="submit" className="btn primary wide" disabled={result === 'saving'}>
        Зберегти розклад
      </button>
      <p role="status">
        {result === 'saved' && 'Збережено.'}
        {result === 'failed' && 'Не вдалося зберегти. Спробуйте ще раз.'}
      </p>
    </form>
  );
}

function Test() {
  const [result, setResult] = useState('');
  return (
    <>
      <button
        type="button"
        className="btn wide"
        onClick={() => {
          setResult('Надсилаємо…');
          sendTest().then(
            (sent) =>
              setResult(
                sent
                  ? 'Надіслано на всі ваші пристрої. Воно має з’явитися за кілька секунд.'
                  : 'Немає пристроїв, які можуть його отримати. Вимкніть і ввімкніть нагадування.',
              ),
            () => setResult('Не вдалося надіслати. Спробуйте ще раз.'),
          );
        }}
      >
        Надіслати пробне
      </button>
      <p role="status">{result}</p>
    </>
  );
}

const DISMISSED = 'reminder-dismissed';

/** On Home after the first finished session, until the learner decides. */
export function ReminderCard() {
  const { progress } = useApp();
  const { state, turnOn } = useReminder();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) !== null);
  const [justOn, setJustOn] = useState(false);
  const dismiss = () => {
    localStorage.setItem(DISMISSED, '1');
    setDismissed(true);
  };
  if (state.status !== 'ready' || !canNotify() || !progress.done.size) return null;
  if (justOn && state.on)
    return (
      <section className="card" aria-label="Нагадування">
        <p role="status">
          Нагадаємо о {state.reminder.at}. Час і дні можна змінити в <a href="#/profile">профілі</a>
          .
        </p>
      </section>
    );
  if (dismissed || state.on || state.blocked) return null;
  return (
    <section className="card" aria-labelledby="reminder-title">
      <h2 id="reminder-title">Нагадувати щоранку?</h2>
      <p>
        Одне сповіщення о {state.reminder.at}: що сьогодні за тема і скільки карток чекає. Якщо
        сесію пройдено, воно не прийде.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={dismiss}>
          Не зараз
        </button>
        <button type="button" className="btn primary" onClick={() => void turnOn().then(setJustOn)}>
          Увімкнути
        </button>
      </div>
    </section>
  );
}
