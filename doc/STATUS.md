# Статус проекта Aikiduck (RubberDuck)

Единый документ актуального состояния проекта для команды (`serlysenko`, `hangmeter`) и ИИ-менеджера. Обновляется атомарно в рамках каждого Pull Request согласно `CODING_GUIDELINES.md`.

---

## 1. Инфраструктура и продакшен-окружение
- **Домен:** `https://aikiduck.ru` (работает по HTTPS).
- **VPS:** Debian/Ubuntu (`178.22.24.58`), вход только по SSH-ключам под пользователем `support`, настроены `UFW` (открыты порты `22`, `80`, `443`) и `Fail2Ban`.
- **Директория проекта на сервере:** `/opt/aikiduck`.
- **Контейнеры (`docker compose`):**
  - `rubberduck_caddy` (`caddy:2-alpine`) — Reverse Proxy, автоматический выпуск и продление TLS-сертификатов, редирект HTTP -> HTTPS.
  - `rubberduck_backend` (`node:22-alpine`) — приложение на Fastify + раздача статики фронтенда.
  - `rubberduck_db` (`postgres:15-alpine`) — база данных PostgreSQL 15.
- **Внешние сервисы и секреты (настроены в `.env` на VPS и проброшены в `docker-compose.yml`):**
  - **Google OAuth 2.0:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, Redirect URI `https://aikiduck.ru` (пока в режиме `Testing`).
  - **DeepSeek API:** `DEEPSEEK_API_KEY` (модель `deepseek-flash`).

---

## 2. Актуальный прогресс
- **7 декабря 2026 г. — Пагинация истории чекинов (issue #43):**
  - Журнал показывает общее число завершённых чекинов и страницы по 10 записей. API возвращает страницу и метаданные пагинации. Миграция БД не требуется.
- **6 декабря 2026 г. — Системный промпт DeepSeek (issue #41):**
  - Роль Айки-утки и правила ответа перенесены в `backend/prompts/deepseek-api-system.md`. Файл проверяется при запуске бэкенда. Миграция БД не требуется.
- **6 декабря 2026 г. — Вынос текстов интерфейса в словарь (issue #38):**
  - Все русские подписи интерфейса, названия 10 состояний, статусы и ошибки вынесены в `backend/public/locales/ru.json` с безопасной подстановкой через `textContent` и `setAttribute`.
  - В `index.html` сохранены резервные fallback-тексты; добавлены юнит-тесты валидности JSON и сверки ключей.
- **5–6 декабря 2026 г. — Фавиконки и регламент:**
  - Добавлены и подключены `favicon.ico` и `favicon.png` в `backend/public/`.
  - Актуализирован `init.sql` (единое определение `CREATE TABLE sessions`) и ужесточены правила миграций и локализации в `CODING_GUIDELINES.md`.
- **Журнал (история) чекинов в личном кабинете:**
  - Добавлен защищённый эндпоинт `GET /api/sessions` для завершённых чекинов с изоляцией по `user_id`.
  - В шапке аккаунта добавлена кнопка «История чекинов», открывающая таблицу (Дата, Время, Состояния) и модальное окно (`<dialog>`) со всеми деталями записи, включая `context_text` и `ai_response`.
- **Интеграция DeepSeek API — ответ Айки-утки:**
  - Реализован вызов `https://deepseek.com` (`deepseek-flash`, `thinking: { type: "disabled" }`, нативный `fetch` с `AbortSignal.timeout(25000)`).
  - Настроен системный промпт в философии психологического айкидо (признание состояния без вины, защитный смысл, один посильный микро-шаг, защита от prompt injection) и graceful fallback при сбоях API.
  - Ответ сохраняется в колонку `ai_response TEXT NULL` таблицы `sessions` с оптимистичной блокировкой через `xmin::text`. Применена миграция `migrations/003-checkin-ai-response.sql`.
- **Выгрузка контекста чекина:**
  - После выбора 1–4 состояний добавлен экран с полем `context_text` (до 4000 символов) и кнопкой «Получить поддержку». Применена миграция `migrations/002-checkin-context.sql`.
- **Авторизация через Google OAuth 2.0:**
  - Реализован вход через Google (`prompt=select_account`) и хранение сессий в PostgreSQL (`users`, `auth_sessions`).
- **Базовый интерфейс и инфраструктура (Этапы 1–3):**
  - Развёрнут VPS, Docker Compose, Caddy с авто-SSL, экран приветствия («Don't fight yourself») и микро-диагностика выбора состояний.

---

## 3. Памятка по деплою на VPS
- После изменения `backend/server.js` или системного промпта обновите рабочую копию и пересоздайте контейнер. Compose монтирует весь каталог `backend` в `/app`, включая `prompts/`.
  ```bash
  cd /opt/aikiduck
  git pull origin main
  docker compose up -d --force-recreate backend
  ```
- При обновлении только статики (`backend/public/`) достаточно `git pull origin main`.
- Если в PR добавлена новая миграция в `migrations/`, накатывать её на контейнер `db` **до** перезапуска `backend`:
  ```bash
  docker compose exec -T db sh -c 'exec psql -v ON_ERROR_STOP=1 -U "\(POSTGRES_USER" -d "\)POSTGRES_DB"' < migrations/<файл>.sql
  ```

---

## 4. Бэклог (Следующие шаги)
- [ ] **Трекинг микро-шагов (`micro_actions`):** сохранение предложенного микро-шага после ответа Айки-утки и отметка его выполнения пользователем (таблица уже есть в `init.sql`).
- [ ] **Улучшение журнала чекинов:** удаление записи из модального окна, повторная генерация ответа при сработавшем fallback.
- [ ] **Разбор защитной функции (`session_insights`):** углубление сценария психологического айкидо (`avoided_fear`, `protective_func`).
- [ ] **Публичный запуск Google OAuth:** перевод приложения в Google Cloud Console из режима `Testing` в `Production`.
