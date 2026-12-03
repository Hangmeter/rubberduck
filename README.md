# RubberDuck

Инструкция по [развёртыванию Aikiduck через HTTPS](doc/howto/HOWTO-Configure-HTTPS.md).

## Проверка бэкенда

Из папки `backend/` установите зависимости через `npm ci`, затем выполните:

```bash
npm test
```

Эталонные юнит-тесты находятся в `backend/test/server.test.js`. Они используют CommonJS, встроенные `node:test` и `node:assert/strict`, `fastify.inject()` и моки `pool.query`. PostgreSQL, Docker и `DATABASE_URL` для них не нужны. Перед созданием PR этот запуск обязателен согласно `CODING_GUIDELINES.md`.

Существующие интеграционные тесты сохранены отдельно:

```bash
npm run test:integration
```

Для них предварительно нужна отдельная тестовая PostgreSQL с применённым `init.sql` и переменной `DATABASE_URL`, указывающей на неё. Тесты создают и удаляют свои сессии; рабочую БД использовать не следует.
