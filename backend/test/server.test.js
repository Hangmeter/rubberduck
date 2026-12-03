const { describe, test, mock, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fastify = require('../server');
const { pool } = fastify;

// Pool создаётся при импорте, но соединения открываются только по запросу.
// Подменяем query у того же экземпляра, который используют HTTP-маршруты.
describe('HTTP-маршруты Aikiduck без PostgreSQL', { concurrency: false }, () => {
  let query;

  beforeEach(() => {
    // Неожиданный SQL не должен обращаться к реальной БД.
    query = mock.method(pool, 'query', async () => {
      throw new Error('Для запроса не настроен ответ мока');
    });
  });

  afterEach(() => {
    // Восстанавливаем методы даже после падения assert, чтобы тесты были независимы.
    mock.restoreAll();
  });

  after(async () => {
    // onClose также вызывает pool.end(): процесс завершается без открытых хэндлов.
    await fastify.close();
  });

  test('импорт не запускает HTTP-сервер и не подключается к БД', () => {
    assert.equal(fastify.server.listening, false);
    assert.equal(pool.totalCount, 0);
    assert.equal(query.mock.callCount(), 0);
  });

  test('GET / отдаёт приветственную HTML-страницу', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/' });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /text\/html/);
    assert.match(response.body, /<!DOCTYPE html>/i);
    assert.match(response.body, /Aikiduck/);
    assert.match(response.body, /Оценить своё состояние/);
    assert.equal(query.mock.callCount(), 0);
  });

  test('GET /api/health работает без обращения к БД', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/api/health' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'OK', message: 'Aikiduck backend is running' });
    assert.equal(query.mock.callCount(), 0);
  });

  test('POST /api/sessions возвращает id созданного чекина', async () => {
    query.mock.mockImplementation(async () => ({ rows: [{ id: 7 }] }));
    const response = await fastify.inject({ method: 'POST', url: '/api/sessions' });
    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), { id: 7 });
    assert.equal(query.mock.callCount(), 1);
    assert.match(query.mock.calls[0].arguments[0], /INSERT INTO sessions DEFAULT VALUES RETURNING id/);
  });

  test('сохранение состояний передаёт данные SQL-параметрами', async () => {
    // Текст с SQL-символами остаётся параметром и не попадает в строку запроса.
    const userText = "Тревожно; '); DROP TABLE sessions; --";
    const saved = { session_id: 7, emotions: ['ANXIETY', 'CHAOS'], user_text: userText };
    query.mock.mockImplementation(async () => ({ rows: [saved] }));
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state',
      payload: { emotions: ['ANXIETY', 'CHAOS'], user_text: userText },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), saved);
    assert.equal(query.mock.callCount(), 1);
    const [sql, params] = query.mock.calls[0].arguments;
    assert.equal(typeof sql, 'string');
    assert.match(sql, /INSERT INTO session_states/);
    assert.match(sql, /VALUES\s*\(\$1,\s*\$2::emotion_type\[\],\s*\$3\)/);
    assert.deepEqual(params, [7, ['ANXIETY', 'CHAOS'], userText]);
    assert.equal(sql.includes(userText), false);
  });

  test('неправильный выбор отклоняется до вызова query', async () => {
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', payload: { emotions: [] },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(query.mock.callCount(), 0);
  });

  test('ошибка внешнего ключа возвращает 404 для отсутствующей сессии', async () => {
    query.mock.mockImplementation(async () => {
      throw Object.assign(new Error('Нет сессии'), { code: '23503' });
    });
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', payload: { emotions: ['FROZEN'] },
    });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), { message: 'Сессия не найдена' });
    assert.equal(query.mock.callCount(), 1);
  });

  test('сбой БД возвращает 500 без утечки деталей, сервер продолжает работать', async () => {
    query.mock.mockImplementation(async () => {
      throw new Error('Служебные детали подключения к БД');
    });
    // Покрываем общий обработчик и проброс ошибки из сохранения состояний.
    for (const request of [
      { method: 'POST', url: '/api/sessions' },
      { method: 'POST', url: '/api/sessions/7/state', payload: { emotions: ['FROZEN'] } },
    ]) {
      const response = await fastify.inject(request);
      assert.equal(response.statusCode, 500);
      assert.deepEqual(response.json(), {
        message: 'Не удалось сохранить данные. Попробуйте ещё раз.',
      });
    }
    assert.equal(query.mock.callCount(), 2);
    const health = await fastify.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
  });
});
