# Розгортання

Сервер працює на Cloud Run, база — Neon, застосунок — Cloudflare Pages. Значення в кутових дужках не зберігаються в репозиторії.

## Перший раз

1. **Google Cloud.** Увімкнути API, створити сховище образів і сервісний акаунт без жодних ролей, крім читання своїх секретів.

   ```sh
   export CLOUDSDK_ACTIVE_CONFIG_NAME=ai-ladder PROJECT=<id> REGION=europe-west3
   gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   gcloud artifacts repositories create server --repository-format=docker --location=$REGION
   gcloud iam service-accounts create ladder-server
   ```

2. **OAuth-клієнт.** У Google Cloud Console → Google Auth Platform: аудиторія External, застосунок опублікований, тип клієнта Web application, redirect URI `https://ai-ladder.pages.dev/api/auth/callback`. Потрібні лише `openid` і `email`.

3. **Секрети** `database-url` (рядок Neon з `-pooler`) і `google-client-secret`. Значення передавати через stdin, щоб вони не потрапили в історію команд:

   ```sh
   gcloud secrets create <name> --data-file=-
   gcloud secrets add-iam-policy-binding <name> --role=roles/secretmanager.secretAccessor \
     --member=serviceAccount:ladder-server@$PROJECT.iam.gserviceaccount.com
   ```

4. **Адреса сервера для Pages:** `npx wrangler pages secret put API_ORIGIN --project-name ai-ladder`.

5. **Нагадування** ([рішення](decisions/0006-reminders.md)). Ключ VAPID, акаунт для викликів, черга й задача:

   ```sh
   gcloud services enable cloudscheduler.googleapis.com cloudtasks.googleapis.com
   (cd server && go run ./cmd/server vapid-key) | gcloud secrets create vapid-private-key --data-file=-
   # доступ до секрету — як у кроці 3

   SERVER=serviceAccount:ladder-server@$PROJECT.iam.gserviceaccount.com
   CALLER=ladder-reminder@$PROJECT.iam.gserviceaccount.com
   gcloud iam service-accounts create ladder-reminder
   gcloud iam service-accounts add-iam-policy-binding $CALLER --role=roles/iam.serviceAccountUser --member=$SERVER

   gcloud tasks queues create reminders --location=$REGION --max-attempts=5
   gcloud tasks queues add-iam-policy-binding reminders --location=$REGION --role=roles/cloudtasks.enqueuer --member=$SERVER

   gcloud iam roles create ladderReminderSchedule --project=$PROJECT --permissions=cloudscheduler.jobs.update
   gcloud projects add-iam-policy-binding $PROJECT --role=projects/$PROJECT/roles/ladderReminderSchedule --member=$SERVER --condition=None
   gcloud scheduler jobs create http reminder --location=$REGION --schedule='0 9 * * *' --time-zone=Europe/Kyiv \
     --uri=https://ai-ladder.pages.dev/api/reminder/run --http-method=POST \
     --oidc-service-account-email=$CALLER --oidc-token-audience=https://ai-ladder.pages.dev \
     --max-retry-attempts=3 --min-backoff=30s --attempt-deadline=60s
   ```

6. **Бюджетний алерт на $1** у розділі Billing → Budgets & alerts.

## Кожен реліз

Порядок важливий: схема → сервер → застосунок. Команди запускати з чистої копії `main`.

```sh
# 1. Схема. Міграції беруть пряме з'єднання, без пулера.
(cd server && DATABASE_URL="$DATABASE_URL_UNPOOLED" go run ./cmd/server migrate)

# 2. Сервер.
IMAGE=$REGION-docker.pkg.dev/$PROJECT/server/server:$(git rev-parse --short HEAD)
gcloud auth configure-docker $REGION-docker.pkg.dev
docker build --platform linux/amd64 -t $IMAGE server && docker push $IMAGE
gcloud run deploy server --image=$IMAGE --region=$REGION --allow-unauthenticated \
  --service-account=ladder-server@$PROJECT.iam.gserviceaccount.com \
  --min-instances=0 --max-instances=1 --memory=256Mi \
  --set-env-vars='^;^PUBLIC_URL=https://ai-ladder.pages.dev;GOOGLE_CLIENT_ID=<id>;ALLOWED_EMAILS=<emails>;REMINDER_JOB=projects/<id>/locations/<region>/jobs/reminder;REMINDER_QUEUE=projects/<id>/locations/<region>/queues/reminders;REMINDER_CALLER=<caller>' \
  --set-secrets=DATABASE_URL=database-url:latest,GOOGLE_CLIENT_SECRET=google-client-secret:latest,VAPID_PRIVATE_KEY=vapid-private-key:latest

# 3. Застосунок. Запускати з app/: там лежить functions/.
make content DRAFTS=1 && npm run -w app build
(cd app && npx wrangler pages deploy dist --project-name ai-ladder --branch main)
```

Перевірка: `curl https://ai-ladder.pages.dev/api/health`.

`--allow-unauthenticated` потрібен, бо Pages Function не має облікового запису Google. Доступ до даних захищає сесія. `--max-instances=1` обмежує витрати.
