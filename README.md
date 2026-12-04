# RubberDuck

Инструкция по [развёртыванию Aikiduck через HTTPS](doc/howto/HOWTO-Configure-HTTPS.md).

## Вход через Google

В Google Cloud Console укажите для веб-клиента адрес перенаправления
`https://aikiduck.ru/api/auth/google/callback`. Если приложение OAuth в режиме тестирования,
добавьте аккаунты для проверки в список тестовых пользователей.

Перенесите переменные `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` и
`SESSION_SECRET` из [`.env.example`](.env.example) в существующий `.env`. Сгенерируйте секрет
сессии через `openssl rand -hex 32` и храните его постоянным между обновлениями.

Для развёрнутого проекта сначала примените [миграцию БД](doc/db_schema.md#обновление-существующей-базы),
затем выполните `docker compose up -d`. Проверьте вход через Google, обновите страницу и
сохраните чекин. После выхода кнопка входа снова появится в шапке.

## Проверка бэкенда

Из папки `backend/` установите зависимости через `npm ci`, затем выполните:

```bash
npm test
```

Эталонные юнит-тесты находятся в `backend/test/server.test.js`. Они используют CommonJS, встроенные `node:test` и `node:assert/strict`, `fastify.inject()` и моки `pool.query`. PostgreSQL, Docker и `DATABASE_URL` для них не нужны. Перед созданием PR этот запуск обязателен согласно `CODING_GUIDELINES.md`.

Интеграционные тесты с имитацией ответов Google запускаются отдельно:

```bash
npm run test:integration
```

Для них предварительно нужна отдельная тестовая PostgreSQL с применённым `init.sql` и переменной `DATABASE_URL`, указывающей на неё. Тесты создают и удаляют свои аккаунты и чекины.
