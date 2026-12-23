import AxeBuilder from '@axe-core/playwright';
import type { Bundle, BundleLab, Question } from '@ai-ladder/tools/bundle';
import { expect, type Page, test } from '@playwright/test';

async function start(page: Page): Promise<Bundle> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Почати' }).click();
  await expect(page.getByRole('heading', { name: 'Мапа навичок' })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY), 'Home opens at the top').toBe(0);
  return page.evaluate(async () => (await fetch('/content/bundle.json')).json() as Promise<Bundle>);
}

async function answer(page: Page, q: Question, correctly: boolean) {
  await pick(page, q, correctly);
  await page.getByRole('button', { name: 'Перевірити' }).click();
  await expect(
    page.getByText(correctly ? 'Правильно' : 'Неправильно', { exact: false }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Далі' }).click();
}

async function answerPlacement(page: Page, q: Question, correctly = true) {
  await pick(page, q, correctly);
  await page.getByRole('button', { name: 'Далі' }).click();
}

async function pick(page: Page, q: Question, correctly: boolean) {
  await expect(page.getByRole('heading', { name: q.prompt })).toBeVisible();
  if (q.type === 'numeric') {
    const value = correctly ? q.answer : q.answer + 1000;
    await page.getByRole('textbox').fill(String(value).replace('.', ','));
  } else {
    const right = Array.isArray(q.answer) ? q.answer : [q.answer];
    const wrong =
      q.type === 'order'
        ? [...right].reverse()
        : [q.options.findIndex((_, i) => !right.includes(i))];
    for (const i of correctly ? right : wrong)
      await page.getByRole('button', { name: q.options[i], exact: true }).click();
  }
}

function mainQuestions(bundle: Bundle, lesson = 0) {
  const questions = bundle.lessons[lesson]?.questions.filter((q) => !q.reserve) ?? [];
  expect(questions).toHaveLength(5);
  return questions;
}

test('a full session works offline and survives a restart', async ({ page, context }) => {
  const bundle = await start(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();

  await page.getByRole('link', { name: 'Почати' }).click();
  await expect(page.getByRole('heading', { name: 'Суть' })).toBeVisible();
  await page.getByRole('button', { name: 'Простими словами' }).click();
  await expect(page.getByRole('heading', { name: 'Де аналогія не працює' })).toBeVisible();
  await page.getByRole('button', { name: 'До тесту' }).click();

  for (const q of mainQuestions(bundle)) await answer(page, q, true);
  await expect(page.getByRole('heading', { name: '5 з 5' })).toBeVisible();

  await page.getByRole('link', { name: 'До повторення' }).click();
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Показати відповідь' }).click();
    await page.getByRole('button', { name: 'Добре' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Готово' })).toBeVisible();

  await page.goto('/');
  await expect(page.getByText('1 день')).toBeVisible();
  await expect(page.getByText('34 XP із 500')).toBeVisible();
  await expect(page.getByText('Сесію на сьогодні пройдено')).toBeVisible();
  await expect(page.getByText('На сьогодні карток немає.')).toBeVisible();
});

test('repeated mistakes bring an extra question, and the test still ends', async ({ page }) => {
  const bundle = await start(page);
  await page.getByRole('link', { name: 'Почати' }).click();
  await page.getByRole('button', { name: 'До тесту' }).click();
  for (const q of mainQuestions(bundle)) await answer(page, q, false);

  await expect(page.getByText('додаткове питання')).toBeVisible();
  const prompt = await page.getByRole('heading', { level: 1 }).textContent();
  const extra = bundle.lessons[0]?.questions.find((q) => q.prompt === prompt);
  if (!extra) throw new Error('unknown extra question');
  expect(extra.reserve).toBe(true);
  await answer(page, extra, true);
  await expect(page.getByRole('heading', { name: '1 з 6' })).toBeVisible();

  await page.goto('/#/profile');
  await expect(page.getByText(/Слабкі концепти: .*токен/)).toBeVisible();
});

test('the placement test skips what the learner knows and agrees to skip', async ({ page }) => {
  const bundle = await start(page);
  const title = (n: number) => bundle.lessons[n - 1]?.title ?? '';
  const asked = bundle.placements[0]?.questions ?? [];
  await page.getByRole('link', { name: 'Пройти тест' }).click();
  for (const { lessons, question } of asked) {
    if (lessons.includes('p1-l03-transformer'))
      await page.getByRole('button', { name: 'Не знаю' }).click();
    else await answerPlacement(page, question, !lessons.includes('p1-l07-metrics'));
  }

  await expect(page.getByRole('heading', { name: '12 з 15' })).toBeVisible();
  // One wrong answer about metrics and batching keeps both lessons.
  await expect(page.getByRole('checkbox')).toHaveCount(9);
  await page.getByRole('checkbox', { name: title(2) }).uncheck();
  await page.getByText('Розбір відповідей').click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Зберегти план' }).click();

  await expect(page.getByRole('heading', { level: 1, name: title(2) })).toBeVisible();
  await expect(page.getByText('Що ви вже знаєте?')).toBeHidden();
  await expect(page.getByRole('link', { name: `${title(1)} знаю, лише повторення` })).toBeVisible();
  await expect(page.getByText('знаю, лише повторення')).toHaveCount(8);
  await expect(page.getByText('16 карток чекають, за раз — 5')).toBeVisible();
  await expect(page.getByText('0 XP із 500')).toBeVisible();
});

test('the placement test can be refused, and stays on the map', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Пропустити' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Мапа навичок' })).toBeVisible();
  await expect(page.getByText('Що ви вже знаєте?')).toBeHidden();
  await page.getByRole('link', { name: 'Вступний тест' }).click();
  await expect(page.getByText('1 з 15')).toBeVisible();
});

test('switching versions returns to the same place', async ({ page }) => {
  await start(page);
  await page.getByRole('link', { name: 'Почати' }).click();
  await page.getByRole('heading', { name: 'Аналогія' }).scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Простими словами' }).click();
  await page.getByRole('button', { name: 'Урок', exact: true }).click();
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(before, -1);
});

test('a term opens from the lesson and goes to the cards', async ({ page }) => {
  await start(page);
  await page.getByRole('link', { name: 'Почати' }).click();
  await page.locator('[data-term=token]').first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Шматок тексту зі словника');
  await sheet.getByRole('button', { name: 'У картки' }).click();
  await expect(sheet.getByRole('button', { name: 'Уже в картках' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('offers to install the app, and remembers a refusal', async ({ page }) => {
  // Chrome fires the real event only in a normal profile, so the test sends its own.
  const offer = () =>
    page.evaluate(() => {
      const event = Object.assign(new Event('beforeinstallprompt'), {
        prompt: () => {
          document.title = 'prompted';
          return Promise.resolve();
        },
      });
      window.dispatchEvent(event);
    });
  await start(page);
  await offer();
  await page.getByRole('button', { name: 'Встановити' }).click();
  await expect(page).toHaveTitle('prompted');
  await expect(page.getByRole('heading', { name: 'Встановіть застосунок' })).toBeHidden();

  await offer();
  await page.getByRole('button', { name: 'Не зараз' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Мапа навичок' })).toBeVisible();
  await offer();
  await expect(page.getByRole('heading', { name: 'Встановіть застосунок' })).toBeHidden();

  await page.goto('/#/profile');
  await expect(page.getByRole('button', { name: 'Встановити застосунок' })).toBeVisible();
});

test('progress moves between two devices, and signing out clears one of them', async ({
  browser,
}) => {
  const account = { name: 'fakeidp_subject', value: crypto.randomUUID(), url: 'http://localhost' };
  const device = async () => {
    const context = await browser.newContext();
    await context.addCookies([account]);
    return { context, page: await context.newPage() };
  };
  const phone = await device();
  const bundle = await start(phone.page);
  // From now on the service worker answers page loads; sign-in still has to reach the server.
  await phone.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.page.reload();
  await phone.page.getByRole('link', { name: 'Профіль' }).click();
  await phone.page.getByRole('link', { name: 'Увійти через Google' }).click();
  await expect(phone.page.getByText('Усе синхронізовано')).toBeVisible();

  // Offline on the phone: the lesson and the test wait in the queue.
  await phone.context.setOffline(true);
  await phone.page.goto('/#/');
  await phone.page.getByRole('link', { name: 'Почати' }).click();
  await phone.page.getByRole('button', { name: 'До тесту' }).click();
  for (const q of mainQuestions(bundle)) await answer(phone.page, q, true);
  await phone.page.getByRole('link', { name: 'На головну' }).click();
  await expect(phone.page.getByText('30 XP')).toBeVisible();
  await phone.context.setOffline(false);
  await phone.page.getByRole('link', { name: 'Профіль' }).click();
  await expect(phone.page.getByText('Усе синхронізовано')).toBeVisible();

  // The laptop signs in from the first screen and skips the questions.
  const laptop = await device();
  await laptop.page.goto('/');
  await laptop.page.getByRole('link', { name: 'Увійдіть' }).click();
  await expect(laptop.page.getByText('Усе синхронізовано')).toBeVisible();
  await laptop.page.getByRole('link', { name: 'Головна' }).click();
  await expect(laptop.page.getByText('30 XP')).toBeVisible();
  await laptop.page.getByRole('link', { name: 'Повторити' }).click();
  await laptop.page.getByRole('button', { name: 'Показати відповідь' }).click();
  await laptop.page.getByRole('button', { name: 'Добре' }).click();
  await laptop.page.goto('/#/profile');
  await expect(laptop.page.getByText('Усе синхронізовано')).toBeVisible();

  // And back: the review from the laptop reaches the phone.
  await phone.page.reload();
  await phone.page.getByRole('link', { name: 'Головна' }).click();
  await expect(phone.page.getByText('32 XP')).toBeVisible();

  // The welcome screen shows up before the page has reloaded itself.
  const reloaded = laptop.page.waitForEvent('load');
  await laptop.page.getByRole('button', { name: 'Вийти' }).click();
  await reloaded;
  await expect(laptop.page.getByRole('heading', { name: 'Вітаю!' })).toBeVisible();
  await laptop.page.reload();
  await expect(laptop.page.getByRole('heading', { name: 'Вітаю!' })).toBeVisible();
  await phone.page.reload();
  await expect(phone.page.getByText('32 XP')).toBeVisible();
});

test('signing in on the empty device first explains what to do', async ({ browser }) => {
  const account = { name: 'fakeidp_subject', value: crypto.randomUUID(), url: 'http://localhost' };
  const device = async () => {
    const context = await browser.newContext();
    await context.addCookies([account]);
    return context.newPage();
  };
  const laptop = await device();
  await laptop.goto('/');
  await laptop.getByRole('link', { name: 'Увійдіть' }).click();
  await expect(laptop.getByText('В акаунті ще немає прогресу')).toBeVisible();
  await expect(laptop.getByRole('link', { name: 'Увійдіть' })).toBeHidden();

  // Checking again must not lose what is already typed.
  const field = laptop.getByRole('textbox').first();
  await field.fill('на практиці');
  await laptop.getByRole('button', { name: 'Перевірити ще раз' }).click();
  await expect(laptop.getByRole('button', { name: 'Перевірити ще раз' })).toBeEnabled();
  await expect(field).toHaveValue('на практиці');

  const phone = await device();
  await start(phone);
  await phone.goto('/#/profile');
  await phone.getByRole('link', { name: 'Увійти через Google' }).click();
  await expect(phone.getByText('Усе синхронізовано')).toBeVisible();

  await laptop.getByRole('button', { name: 'Перевірити ще раз' }).click();
  await expect(laptop.getByText('Усе синхронізовано')).toBeVisible();
});

test('Claude gets access, leaves a card, and loses access again', async ({ page, context }) => {
  const google = 'http://localhost:9098';
  await context.addCookies([
    { name: 'fakeidp_subject', value: crypto.randomUUID(), url: 'http://localhost' },
  ]);
  const bundle = await start(page);

  // Claude opens this page. Sign-in comes first, then the question.
  const verifier = 'a-verifier-that-is-long-enough-for-the-specification';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const client = { client_id: `${google}/claude`, redirect_uri: `${google}/claude/callback` };
  const query = new URLSearchParams({
    ...client,
    response_type: 'code',
    code_challenge: Buffer.from(hash).toString('base64url'),
    code_challenge_method: 'S256',
  });
  await page.goto(`/api/oauth/authorize?${query}`);
  await expect(page.getByRole('heading', { name: /доступ до вашого навчання/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Дозволити' }).click();
  await expect(page.getByText('"connected":true')).toBeVisible();

  const code = new URL(page.url()).searchParams.get('code') ?? '';
  const answer = await page.request.post('/api/oauth/token', {
    form: { ...client, grant_type: 'authorization_code', code, code_verifier: verifier },
  });
  const { access_token } = (await answer.json()) as { access_token: string };
  const tool = (name: string, args: object) =>
    page.request.post('/mcp', {
      headers: {
        Authorization: `Bearer ${access_token}`,
        Accept: 'application/json, text/event-stream',
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
    });
  const addCard = () =>
    tool('add_flashcard', { front: 'Питання від Claude', back: 'Відповідь', concept: 'token' });
  const reviewLab = async (lab: BundleLab, met: boolean) => {
    const answer = await tool('submit_lab_review', {
      lab_id: lab.id,
      verdict: met ? 'passed' : 'needs_work',
      scores: lab.rubric.map((r, i) => ({
        criterion_id: r.id,
        met: met || i > 0,
        comment: 'Див. таблицю.',
      })),
      feedback: met ? 'Тепер усе є.' : 'Бракує рядка журналу.',
      evidence_quote: 'size = 896.00 MiB',
    });
    expect(await answer.text()).toContain('"saved":true');
  };
  expect(await (await addCard()).text()).toContain('"saved":true');

  await page.goto('/#/profile');
  await expect(page.getByText('Усе синхронізовано')).toBeVisible();
  await expect(page.getByText(/Claude, підключено/)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.goto('/#/review');
  await expect(page.getByRole('heading', { name: 'Питання від Claude' })).toBeVisible();
  await page.getByRole('button', { name: 'Прибрати' }).click();
  await page.getByRole('link', { name: 'На головну' }).last().click();
  await expect(page.getByText('На сьогодні карток немає.')).toBeVisible();

  // A lab goes back once, then it is accepted. Both reviews show up in the app.
  const lab = bundle.labs[0];
  if (!lab) throw new Error('no labs');
  await reviewLab(lab, false);
  await page.goto(`/#/lab/${lab.id}`);
  await page.reload();
  const review = page.getByRole('region', { name: 'Рецензія Claude' });
  await expect(review).toContainText('Потрібно доопрацювати');
  await expect(review).toContainText('Бракує рядка журналу.');
  await reviewLab(lab, true);
  await page.reload();
  await expect(review).toContainText('Зараховано, +150 XP');
  await expect(page.getByRole('button', { name: 'Перевірити з Claude' })).toBeHidden();
  await page.getByText('Попередні рецензії').click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto('/#/');
  await expect(page.getByText('150 XP із 500')).toBeVisible();

  // The boss waits for the lessons. The placement test can stand in for them.
  const boss = bundle.labs.find((l) => l.kind === 'boss');
  if (!boss) throw new Error('no boss');
  await page.getByRole('link', { name: `Бос етапу: ${boss.title} ще 12 уроків` }).click();
  await expect(page.getByText('лишилося 12 уроків')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Перевірити з Claude' })).toBeHidden();
  await page.goto('/#/placement/1');
  for (const { question } of bundle.placements[0]?.questions ?? [])
    await answerPlacement(page, question);
  await page.getByRole('button', { name: 'Зберегти план' }).click();
  await expect(page.getByRole('heading', { name: 'Усі доступні уроки пройдено' })).toBeVisible();
  await expect(page.getByRole('heading', { name: `Бос етапу: ${boss.title}` })).toBeVisible();
  await page.goto('/#/profile');
  await expect(page.getByText('Усе синхронізовано')).toBeVisible();
  await reviewLab(boss, true);
  await page.goto(`/#/lab/${boss.id}`);
  await page.reload();
  await expect(review).toContainText('Зараховано, +500 XP');
  await page.goto('/#/');
  await expect(page.getByText('LLM-практик')).toBeVisible();

  await page.goto('/#/profile');
  await page.getByRole('button', { name: 'Відключити' }).click();
  await expect(page.getByText(/Claude, підключено/)).toBeHidden();
  expect((await addCard()).status()).toBe(401);
});

test('video: nothing from YouTube until the learner asks', async ({ page, context }) => {
  const asked: string[] = [];
  await context.route(/youtube|ytimg/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<title>player</title>' });
  });
  await start(page);
  await page.goto('/#/lesson/p1-l08-kv-cache');
  await expect(page.getByRole('heading', { name: 'Відеофрагмент, 1:50' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Дивитися' }).click();
  await expect(page.getByText('Для відео потрібен інтернет.')).toBeVisible();
  expect(asked).toEqual([]);

  await context.setOffline(false);
  await page.getByRole('button', { name: 'Дивитися' }).click();
  await expect(page.locator('.video iframe')).toBeVisible();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toMatch(/youtube-nocookie\.com\/embed\/80bIUggRJf4\?start=356&end=466&/);
});

test('reminders: offered after a session, set up in the profile, shown by the browser @alone', async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: 'fakeidp_subject', value: crypto.randomUUID(), url: 'http://localhost' },
  ]);
  await context.grantPermissions(['notifications']);
  // A test browser has no connection to a push service, so it gets a made-up address.
  const keys = { p256dh: await publicKey(), auth: Buffer.alloc(16).toString('base64url') };
  await page.addInitScript((keys) => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;
    const saved = () => localStorage.getItem('fake-push');
    const subscription = () => ({
      toJSON: () => JSON.parse(saved() ?? '') as unknown,
      unsubscribe: () => Promise.resolve(localStorage.removeItem('fake-push')),
    });
    Object.assign(PushManager.prototype, {
      getSubscription: () => Promise.resolve(saved() && subscription()),
      subscribe: () => {
        localStorage.setItem('fake-push', JSON.stringify({ endpoint, keys }));
        return Promise.resolve(subscription());
      },
    });
  }, keys);

  const bundle = await start(page);
  await page.goto('/#/profile');
  await expect(page.getByText('Щоб увімкнути, увійдіть через Google.')).toBeVisible();
  await page.getByRole('link', { name: 'Увійти через Google' }).click();
  await expect(page.getByRole('button', { name: 'Увімкнути на цьому пристрої' })).toBeVisible();
  await page.getByRole('link', { name: 'Головна' }).click();
  await expect(page.getByRole('heading', { name: 'Мапа навичок' })).toBeVisible();
  await expect(page.getByText('Нагадувати щоранку?')).toBeHidden();

  await page.getByRole('link', { name: 'Почати' }).click();
  await page.getByRole('button', { name: 'До тесту' }).click();
  for (const q of mainQuestions(bundle)) await answer(page, q, true);
  await page.getByRole('link', { name: 'На головну' }).click();
  await page.getByRole('button', { name: 'Увімкнути' }).click();
  await expect(page.getByText('Нагадаємо о 09:00.')).toBeVisible();

  await page.goto('/#/profile');
  await page.getByLabel('Час, за Києвом').fill('07:30');
  await page.getByRole('button', { name: 'неділя' }).click();
  await page.getByRole('button', { name: 'Зберегти розклад' }).click();
  await expect(page.getByText('Збережено.')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.reload();
  await expect(page.getByLabel('Час, за Києвом')).toHaveValue('07:30');
  await expect(page.getByRole('button', { name: 'неділя' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  // The browser hands the message to the real service worker.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const devtools = await context.newCDPSession(page);
  const registered = new Promise<string>((resolve) => {
    devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      if (registrations[0]) resolve(registrations[0].registrationId);
    });
  });
  await devtools.send('ServiceWorker.enable');
  await devtools.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin,
    registrationId: await registered,
    data: JSON.stringify({ title: 'KV-кеш', body: '15 хв', url: '/#/lesson/p1-l08-kv-cache' }),
  });
  const shown = () =>
    page.evaluate(async () => {
      const found = await (await navigator.serviceWorker.ready).getNotifications();
      return found.map((n) => `${n.title}: ${n.body}`);
    });
  await expect.poll(shown).toEqual(['KV-кеш: 15 хв']);

  // Tapping it. Focus needs a real tap, so that step is left out.
  const worker = context.serviceWorkers()[0];
  if (!worker) throw new Error('no service worker');
  const tap = (action: string) =>
    worker.evaluate(async (action) => {
      const scope = self as unknown as { registration: ServiceWorkerRegistration };
      const [notification] = await scope.registration.getNotifications();
      const { WindowClient, NotificationEvent } = self as unknown as {
        WindowClient: { prototype: object };
        NotificationEvent: new (type: string, init: object) => Event;
      };
      Object.assign(WindowClient.prototype, { focus: () => Promise.resolve() });
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification, action }));
    }, action);
  // This server has nobody to wait for an hour, so the learner has to hear about it.
  await tap('snooze');
  await expect.poll(shown).toEqual(['Не вдалося відкласти: Натисніть, щоб відкрити заняття.']);
  await tap('');
  await expect(page).toHaveURL(/lesson\/p1-l08-kv-cache/);

  await page.goto('/#/profile');
  await page.getByRole('button', { name: 'Вимкнути на цьому пристрої' }).click();
  await expect(page.getByRole('button', { name: 'Увімкнути на цьому пристрої' })).toBeVisible();
});

async function publicKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  return Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
}

test('explains why sign-in did not work', async ({ page }) => {
  await page.goto('/#/profile/denied');
  await expect(page.getByRole('alert')).toContainText('не має доступу');
});

test('interactives respond in the lessons that use them', async ({ page }) => {
  await start(page);
  await page.goto('/#/lesson/p1-l08-kv-cache');
  const kv = page.getByRole('region', { name: "Як заповнюється пам'ять" });
  for (let i = 0; i < 3; i++) await kv.getByRole('button', { name: 'Вперед' }).click();
  await expect(kv.getByText('У черзі: D')).toBeVisible();
  await expect(kv.getByRole('button', { name: 'Вперед' })).toBeDisabled();

  const gpu = page.getByRole('region', { name: 'Скільки запитів уміститься?' });
  await expect(gpu.getByRole('status')).toContainText('Максимум запитів: 52');
  await gpu.getByRole('slider').fill('60');
  await expect(gpu.getByRole('status')).toContainText('Не влізе');
  await gpu.getByRole('button', { name: 'INT4' }).click();
  await expect(gpu.getByRole('status')).toContainText('Влізе');

  await page.goto('/#/lesson/p1-l09-batching');
  const batching = page.getByRole('region', { name: 'Та сама черга, два способи' });
  await expect(batching.getByText('Static, кроків: 48')).toBeVisible();
  await batching.getByRole('button', { name: 'Однакова' }).click();
  await expect(batching.getByText('кроків: 24')).toHaveCount(2);
});

for (const colorScheme of ['dark', 'light'] as const) {
  for (const width of [360, 1280]) {
    test(`layout and accessibility: ${colorScheme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 800 });
      const bundle = await start(page);
      const ids = bundle.lessons.map((l) => l.id);
      const routes = [
        '',
        'glossary',
        'profile',
        'review',
        'placement/1',
        ...bundle.labs.map((l) => `lab/${l.id}`),
        ...ids.flatMap((id) => [`lesson/${id}`, `quiz/${id}`]),
      ];
      test.setTimeout(5_000 * routes.length);
      for (const route of routes) {
        await page.goto(`/#/${route}`);
        await expect(
          page.getByRole('heading', { level: 1 }).or(page.locator('main h1')).first(),
        ).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${route} scrolls sideways`).toBeLessThanOrEqual(0);
        const small = await page
          .locator('button:not(.term), a.btn, a.lesson-row, .tabs a, summary')
          .evaluateAll((els) =>
            els.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.textContent),
          );
        expect(small, `${route} has small touch targets`).toEqual([]);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map((v) => `${route}: ${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
      }
    });
  }
}
