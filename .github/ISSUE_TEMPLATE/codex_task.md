---
name: Задача для Codex (Фича / Эндпоинт / Правка)
about: Структурированное ТЗ для постановки задачи ИИ-агенту Codex Web
title: "[Codex] "
labels: ["codex-task"]
assignees: []
---

## Цель задачи
<!-- Опишите в 1–2 предложениях, что должно измениться для пользователя или системы -->


## Контекст и требования к реализации
<!-- Укажите детали: какие эндпоинты добавить, какие поля БД затронуть, какой сценарий работы маскота Aikiduck ожидается -->
- 

## Затрагиваемые компоненты (отметьте нужное)
- [ ] Бэкенд (`backend/server.js`)
- [ ] База данных (`init.sql` — обновить `CREATE TABLE` + новый файл в `migrations/` + `doc/db_schema.md`)
- [ ] Спецификация API (`doc/api/openapi.yaml`)
- [ ] Фронтенд (`backend/public/index.html` — статика HTML/CSS/Vanilla JS, строго в Tone of Voice Aikiduck)
- [ ] Фронтенд (`backend/public/` — HTML/CSS/Vanilla JS + тексты в `locales/ru.json`, строго в Tone of Voice Aikiduck)
- [ ] Юнит-тесты (`backend/test/server.test.js`)

## Критерии приемки (Definition of Done)
- [ ] Код строго соответствует техническому регламенту `CODING_GUIDELINES.md`
- [ ] Все новые/измененные эндпоинты покрыты тестами в `test/server.test.js`, команда `npm test` проходит без ошибок
- [ ] При изменении `init.sql` выполнена проверка через `bash /workspace/rubberduck-setup/start.sh`
- [ ] Документация (`doc/api/openapi.yaml`, `doc/db_schema.md`, `doc/STATUS.md`) обновлена атомарно в этом же PR
- [ ] Все новые тексты интерфейса вынесены в `backend/public/locales/ru.json` (без хардкода в `app.js` и без `innerHTML`), тесты валидации ключей в `test/server.test.js` проходят
- [ ] Pull Request оформлен по шаблону `.github/pull_request_template.md` с указанием `Closes #<номер_этого_issue>`
