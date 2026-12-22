# 0002. Хостинг без власного домену й ліміти безкоштовних планів

- Статус: прийнято
- Дата: 2026-12-22. Ліміти перевіряти раз на квартал

## Контекст

Власного домену немає. PWA на `*.pages.dev` і API на `*.run.app` — різні сайти, тож cookie сесії була б сторонньою, а браузери такі cookie обмежують.

## Рішення

1. **Один origin.** Браузер звертається лише до `*.pages.dev`. Pages Function проксіює `/api/*` на Cloud Run. Cookie стає first-party, CORS не потрібен.
2. **Аудіо — через той самий origin.** Публічний URL `r2.dev` Cloudflare призначає не для продакшну, а альтернатива потребує домену. Тому R2 читається через binding у Pages Function. У M4 перевірити, чи не простіше покласти аудіо у статику Pages (до 25 МіБ на файл).
3. **БД** — Neon, хостинг сервера — Cloud Run з масштабуванням до нуля.
4. **«Відкласти на годину»** — одноразова задача Cloud Tasks: Scheduler працює за розкладом і для цього не підходить.
5. **Метрики й трейси** сервер надсилає сам через OpenTelemetry: опитувати сервіс, що масштабується до нуля, немає сенсу. Бекенд для них обрати в M3.

## Ліміти

| Сервіс | Безкоштовно | Джерело |
|---|---|---|
| Cloudflare Pages | 500 збірок/міс, 20 000 файлів, 25 МіБ на файл; статика без ліміту запитів | [limits](https://developers.cloudflare.com/pages/platform/limits/), [functions](https://developers.cloudflare.com/pages/functions/pricing/) |
| Pages Functions | 100 000 запитів/день (спільно з Workers) | [functions](https://developers.cloudflare.com/pages/functions/pricing/) |
| Cloudflare R2 | 10 ГБ-міс, 1 млн операцій Class A, 10 млн Class B, egress безкоштовно | [pricing](https://developers.cloudflare.com/r2/pricing/) |
| Neon | 100 CU-годин на проєкт, 1 ГБ сховища, 5 ГБ egress; засинає після 5 хв | [pricing](https://neon.com/pricing) |
| Cloud Run (request-based) | 2 млн запитів, 180 000 vCPU-с, 360 000 GiB-с на місяць; пораховано за цінами us-central1 | [pricing](https://cloud.google.com/run/pricing) |
| Cloud Scheduler | 3 задачі на billing account (93 «задача-дні» / 31) | [pricing](https://cloud.google.com/scheduler/pricing) |
| Cloud Tasks | 1 млн операцій/міс | [pricing](https://cloud.google.com/tasks/pricing) |
| Secret Manager | 6 активних версій, 10 000 читань/міс | [pricing](https://cloud.google.com/secret-manager/pricing) |
| Artifact Registry | 0,5 ГБ | [pricing](https://cloud.google.com/artifact-registry/pricing) |

Для одного користувача запас великий. Найтісніші місця: 0,5 ГБ Artifact Registry (старі образи треба чистити автоматично) і 6 версій секретів (старі версії знищувати).

## Наслідки

- API залежить від двох провайдерів, додається один мережевий перехід.
- PWA прив'язана до origin. Якщо згодом з'явиться домен, застосунок доведеться перевстановити й заново дозволити push. Прогрес відновиться з сервера, але несинхронізовані події втратяться: перед переїздом треба синхронізуватися.
- Проєкт Google Cloud — особистий; його ID передається через змінні CI, а не в коді.
