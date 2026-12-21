const { describe, test, mock, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

Object.assign(process.env, {
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_CALLBACK_URL: 'https://aikiduck.test/api/auth/google/callback',
  SESSION_SECRET: 'test-secret-used-only-for-unit-tests',
});
const fastify = require('../server');
const { pool } = fastify;
const { support: { fallback } } = require('../public/locales/ru.json');
const legacyAnswer = {
  validation: 'Похоже, вам тревожно.',
  mechanism_insight: 'Откладывание может снизить напряжение.',
  therapeutic_explanation: 'Можно начать с посильного шага и заметить, что меняется.',
  choices: ['Открыть черновик', 'Записать первый шаг', 'Сделать паузу'],
};
const answer = { ...legacyAnswer, invitation: 'Если захотите, можем вместе наметить посильный план.' };
const promptPath = join(__dirname, '..', 'prompts', 'deepseek-api-system.md');
const user = { id: 4, email: 'aikiduck@example.test', name: 'Aikiduck', avatar_url: null };
const cookie = '__Host-aikiduck-session=' + 'A'.repeat(43);
const headers = { cookie };
const tokenHash = createHmac('sha256', process.env.SESSION_SECRET)
  .update('session:' + 'A'.repeat(43)).digest('base64url');

// Pool создаётся при импорте, но соединения открываются только по запросу.
// Подменяем query у того же экземпляра, который используют HTTP-маршруты.
describe('HTTP-маршруты Aikiduck без PostgreSQL', { concurrency: false }, () => {
  let query;
  let originalDeepSeekKey;

  function authenticatedQuery(handle) {
    query.mock.mockImplementation(async (sql, params) => {
      if (/FROM auth_sessions AS s/.test(sql)) {
        assert.match(sql, /s.expires_at > CURRENT_TIMESTAMP/);
        assert.deepEqual(params, [tokenHash]);
        return { rows: [user] };
      }
      return handle(sql, params);
    });
  }

  function mockState(checkin, structuredAnswer = fallback) {
    authenticatedQuery(sql => sql.includes('WITH checkin AS')
      ? { rows: [{ ...checkin, version: '12' }] }
      : { rows: [{ ai_response_structured: structuredAnswer }] });
  }

  beforeEach(() => {
    originalDeepSeekKey = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    // Неожиданный SQL не должен обращаться к реальной БД.
    query = mock.method(pool, 'query', async () => {
      throw new Error('Для запроса не настроен ответ мока');
    });
  });

  afterEach(() => {
    // Восстанавливаем методы даже после падения assert, чтобы тесты были независимы.
    mock.restoreAll();
    if (originalDeepSeekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalDeepSeekKey;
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
    assert.match(response.body, /Войти через Google/);
    assert.equal(query.mock.callCount(), 0);
  });

  test('форма оценки состояния отдаёт девять подписей в трёх рядах', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/' });
    const form = response.body.match(/<form id="state-form">([\s\S]*?)<\/form>/)?.[1];
    assert.ok(form);
    assert.doesNotMatch(form, /<legend\b|value="AVERSION"/);
    const rows = Array.from(form.matchAll(/<div class="emotion-row">([\s\S]*?)<\/div>/g), ([, row]) =>
      Array.from(row.matchAll(/value="([A-Z]+)"><span data-i18n="states\.\1">([^<]+)<\/span>/g),
        ([, code, label]) => [code, label]));
    assert.deepEqual(rows, [
      [['ANXIETY', 'Тревога'], ['GUILT', 'Вина'], ['SHAME', 'Стыд'], ['IRRITATION', 'Раздражение']],
      [['APATHY', 'Апатия'], ['FATIGUE', 'Переутомление'], ['FROZEN', 'Ступор']],
      [['CHAOS', 'Мысли скачут'], ['PERFECTIONISM', 'Страх неидеальности']],
    ]);
    const locale = require('../public/locales/ru.json');
    assert.deepEqual(Object.fromEntries(rows.flat()), Object.fromEntries(
      Object.entries(locale.states).filter(([code]) => code !== 'AVERSION'),
    ));
    assert.match(response.body, /data-i18n="states\.AVERSION">Не хочется заниматься этой задачей \/ скука</);
    assert.equal(query.mock.callCount(), 0);
  });

  test('журнал отдаёт навигацию и кнопки действий в нужном порядке', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/' });
    const journal = response.body.match(/<section id="history-screen"[^>]*>([\s\S]*?)<\/section>/)?.[1];
    assert.ok(journal);
    const buttons = Array.from(journal.matchAll(/<button\b([^>]+)>/g), match => match[1]);
    assert.match(buttons[0], /id="history-home"/);
    assert.match(buttons[1], /id="history-start".*data-i18n="history.newEntry"/);
    assert.match(buttons[2], /id="history-delete-selected".*data-i18n="history.deletion.selected".*\bdisabled\b/);
    assert.doesNotMatch(buttons[2], /\bhidden\b/);
    assert.ok(journal.indexOf(buttons[2]) < journal.indexOf('<table'));
    assert.equal(query.mock.callCount(), 0);
  });

  test('GET /api/health работает без обращения к БД', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/api/health' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'OK', message: 'Aikiduck backend is running' });
    assert.equal(query.mock.callCount(), 0);
  });

  test('русский словарь содержит все ключи разметки и названия состояний', async () => {
    const publicDir = join(__dirname, '..', 'public');
    const html = ['index.html', 'prompt-compare.html']
      .map(file => readFileSync(join(publicDir, file), 'utf8')).join('\n');
    const locale = JSON.parse(readFileSync(join(publicDir, 'locales', 'ru.json'), 'utf8'));
    const attributes = /\b(data-i18n(?:-placeholder|-aria-label|-alt)?)\s*=\s*(["'])([^"']+)\2/g;
    const checkedAttributes = new Set();
    for (const [, attribute, , key] of html.matchAll(attributes)) {
      checkedAttributes.add(attribute);
      const value = key.split('.').reduce((current, part) => current?.[part], locale);
      assert.ok(typeof value === 'string' && value.trim(), `Нет строки для ${attribute}="${key}"`);
    }
    assert.deepEqual([...checkedAttributes].sort(), [
      'data-i18n', 'data-i18n-alt', 'data-i18n-aria-label', 'data-i18n-placeholder',
    ]);
    const states = ['ANXIETY', 'GUILT', 'SHAME', 'FATIGUE', 'CHAOS', 'AVERSION',
      'APATHY', 'IRRITATION', 'FROZEN', 'PERFECTIONISM'];
    for (const state of states) {
      const label = locale.states[state];
      assert.ok(typeof label === 'string' && label.trim(), `Нет названия для ${state}`);
    }
    const response = await fastify.inject({ method: 'GET', url: '/locales/ru.json' });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /^application\/json\b/);
    assert.deepEqual(response.json(), locale);
    assert.equal(query.mock.callCount(), 0);
  });

  test('страница сравнения доступна напрямую, текст промпта выдаётся после входа', async () => {
    const page = await fastify.inject('/prompt-compare.html');
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /prompt-compare\.js/);
    assert.doesNotMatch((await fastify.inject('/')).body, /prompt-compare/);
    assert.equal((await fastify.inject('/api/prompt-compare/default')).statusCode, 401);

    authenticatedQuery(() => assert.fail('Лишний запрос к базе'));
    const result = await fastify.inject({ url: '/api/prompt-compare/default', headers });
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.deepEqual(result.json(), { prompt_b_text: readFileSync(promptPath, 'utf8').trim() });
  });

  test('запуск сравнения и вердикт требуют входа, своего origin и корректных данных', async () => {
    const comparison = {
      method: 'POST', url: '/api/prompt-compare', payload: { emotions: ['FROZEN'], prompt_b_text: 'Новый промпт' },
    };
    const verdict = { method: 'PATCH', url: '/api/prompt-compare/7/verdict', payload: { verdict: 'TIE' } };
    for (const request of [comparison, verdict]) {
      assert.equal((await fastify.inject(request)).statusCode, 401);
      assert.equal((await fastify.inject({ ...request, headers: { ...headers, origin: 'https://other.test' } })).statusCode, 403);
    }

    for (const invalid of [
      { emotions: [] }, { emotions: ['FROZEN', 'FROZEN'] }, { emotions: ['UNKNOWN'] },
      { emotions: ['ANXIETY', 'GUILT', 'SHAME', 'FATIGUE', 'CHAOS'] },
      { prompt_b_text: '  ' }, { prompt_b_text: 1 }, { prompt_b_text: 'а'.repeat(16001) },
      { prompt_b_text: 'текст\0' }, { context_text: false }, { context_text: 'а'.repeat(4001) },
      { session_id: '7' }, { session_id: 0 },
    ]) {
      const response = await fastify.inject({ ...comparison, headers, payload: { ...comparison.payload, ...invalid } });
      assert.equal(response.statusCode, 400, JSON.stringify(invalid).slice(0, 100));
    }
    for (const invalid of [{ verdict: 'A' }, { comment: false }, { comment: 'а'.repeat(2001) }]) {
      const response = await fastify.inject({ ...verdict, headers, payload: { ...verdict.payload, ...invalid } });
      assert.equal(response.statusCode, 400);
    }
    assert.equal((await fastify.inject({ ...verdict, headers, url: '/api/prompt-compare/0/verdict' })).statusCode, 400);
    assert.equal(query.mock.callCount(), 0);
  });

  test('сравнение вызывает DeepSeek параллельно, разбирает оба формата и скрывает порядок колонок', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    const promptA = readFileSync(promptPath, 'utf8').trim();
    const promptB = '  Экспериментальный промпт\n';
    const checkin = { emotions: ['ANXIETY', 'FROZEN'], context_text: 'Контекст сравнения' };
    const experimental = {
      extra: 'Другой абзац',
      invitation: 'Можно продолжить',
      choices: ['Шаг', '', 42, 'Пауза'],
      mechanism_insight: 'Понимание',
      validation: '  Поддержка  ',
      ignored: { text: 'Вложенное значение' },
    };
    const expectedA = Object.values(answer).flat();
    const expectedB = ['Поддержка', 'Понимание', 'Шаг', 'Пауза', 'Можно продолжить', 'Другой абзац'];
    const requests = [];
    const provider = mock.method(globalThis, 'fetch', async (url, options) => {
      requests.push(JSON.parse(options.body));
      // Оба вызова должны начаться до обработки первого ответа.
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(requests.length, 2);
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'deepseek-flash');
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(JSON.parse(body.messages[1].content), checkin);
      if (body.messages[0].content === promptA) {
        assert.deepEqual(body.response_format, { type: 'json_object' });
        return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
      }
      assert.equal(body.messages[0].content, promptB);
      assert.equal(Object.hasOwn(body, 'response_format'), false);
      return Response.json({ choices: [{ message: { content: JSON.stringify(experimental) } }] });
    });

    authenticatedQuery((sql, params) => {
      if (sql.startsWith('SELECT id FROM sessions')) {
        assert.deepEqual(params, [7, user.id]);
        return { rows: [{ id: 7 }] };
      }
      assert.match(sql, /INSERT INTO prompt_comparisons/);
      return { rows: [{ id: 11 }] };
    });
    const response = await fastify.inject({
      method: 'POST', url: '/api/prompt-compare', headers,
      payload: { ...checkin, prompt_b_text: promptB, session_id: 7 },
    });
    assert.equal(response.statusCode, 201);
    assert.equal(provider.mock.callCount(), 2);
    const [sql, params] = query.mock.calls[2].arguments;
    assert.match(sql, /SELECT id FROM sessions WHERE id = \$2 AND user_id = \$1 FOR KEY SHARE/);
    const order = params[6];
    assert.deepEqual(order.slice().sort(), ['A', 'B']);
    assert.deepEqual(params, [user.id, 7, promptA, promptB, JSON.stringify(expectedA), JSON.stringify(expectedB), order, null, null]);
    const byPrompt = { A: expectedA, B: expectedB };
    assert.deepEqual(response.json(), {
      id: 11, left_paragraphs: byPrompt[order[0]], right_paragraphs: byPrompt[order[1]],
      left_error: null, right_error: null,
    });
  });

  test('при таймауте A сохраняется ошибка, а обычный ответ B сохраняется абзацами', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    const expected = ['Первый абзац.', 'Второй абзац.', 'Третий.'];
    mock.method(globalThis, 'fetch', async (_, options) => {
      if (JSON.parse(options.body).response_format) throw new DOMException('Timeout', 'TimeoutError');
      return Response.json({ choices: [{ message: { content: 'Первый абзац.\r\n\r\n Второй абзац.\nТретий.' } }] });
    });
    authenticatedQuery(() => ({ rows: [{ id: 12 }] }));
    const response = await fastify.inject({
      method: 'POST', url: '/api/prompt-compare', headers,
      payload: { emotions: ['FROZEN'], prompt_b_text: 'Обычный текст' },
    });
    assert.equal(response.statusCode, 201);
    const [, params] = query.mock.calls[1].arguments;
    assert.equal(params[1], null);
    assert.deepEqual(params.slice(4, 6).map(JSON.parse), [[], expected]);
    assert.match(params[7], /не успел/);
    assert.equal(params[8], null);
    const { left_paragraphs, right_paragraphs, left_error, right_error } = response.json();
    const leftIsA = params[6][0] === 'A';
    assert.deepEqual([left_paragraphs, right_paragraphs], leftIsA ? [[], expected] : [expected, []]);
    assert.deepEqual([left_error, right_error], leftIsA ? [params[7], null] : [null, params[7]]);
  });

  test('чужой или отсутствующий связанный чекин отклоняется до вызовов DeepSeek', async () => {
    const provider = mock.method(globalThis, 'fetch', async () => assert.fail('Лишний вызов DeepSeek'));
    authenticatedQuery((sql, params) => {
      assert.match(sql, /SELECT id FROM sessions WHERE id = \$1 AND user_id = \$2/);
      assert.deepEqual(params, [9, user.id]);
      return { rows: [] };
    });
    const response = await fastify.inject({
      method: 'POST', url: '/api/prompt-compare', headers,
      payload: { emotions: ['FROZEN'], prompt_b_text: 'Промпт B', session_id: 9 },
    });
    assert.equal(response.statusCode, 404);
    assert.equal(provider.mock.callCount(), 0);
  });

  test('вердикт раскрывает порядок только после записи сравнения владельцем', async () => {
    const stored = { verdict: 'RIGHT', comment: 'Предпочитаю второй', rated_at: '2026-12-19T12:00:00Z', display_order: ['B', 'A'] };
    authenticatedQuery((sql, params) => {
      assert.match(sql, /UPDATE prompt_comparisons/);
      assert.match(sql, /rated_at = CURRENT_TIMESTAMP/);
      assert.match(sql, /WHERE id = \$1 AND user_id = \$2/);
      assert.match(sql, /RETURNING verdict, comment, rated_at, display_order/);
      const [id] = params;
      assert.deepEqual(params, [id, user.id, 'RIGHT', stored.comment]);
      return { rows: id === 7 ? [stored] : [] };
    });
    for (const id of [7, 8]) {
      const response = await fastify.inject({
        method: 'PATCH', url: `/api/prompt-compare/${id}/verdict`, headers,
        payload: { verdict: 'RIGHT', comment: ' Предпочитаю второй ' },
      });
      assert.equal(response.statusCode, id === 7 ? 200 : 404);
      if (id === 7) assert.deepEqual(response.json(), stored);
      else assert.equal(Object.hasOwn(response.json(), 'display_order'), false);
    }
  });

  test('GET /api/sessions возвращает первую страницу истории только авторизованного пользователя', async () => {
    const entries = [{
      total: '24',
      id: 7,
      created_at: new Date('2026-12-05T19:00:00Z'),
      updated_at: new Date('2026-12-05T19:15:00Z'),
      emotions: ['ANXIETY', 'CHAOS'],
      context_text: 'Пока трудно начать.',
      ai_response: null,
      ai_response_structured: answer,
      selected_choice: null,
    }, {
      total: '24',
      id: 6,
      created_at: new Date('2026-12-04T19:00:00Z'),
      updated_at: null,
      emotions: ['FROZEN'],
      context_text: null,
      ai_response: null,
      ai_response_structured: legacyAnswer,
      selected_choice: legacyAnswer.choices[2],
    }, {
      total: '24',
      id: 5,
      created_at: null,
      updated_at: null,
      emotions: ['AVERSION'],
      context_text: null,
      ai_response: 'Старый текстовый ответ',
      ai_response_structured: null,
      selected_choice: null,
    }];
    authenticatedQuery(() => ({ rows: entries }));
    const response = await fastify.inject({ method: 'GET', url: '/api/sessions?user_id=99', headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(response.json(), {
      sessions: entries.map(({ total, created_at, updated_at, ...entry }) => ({
        ...entry, created_at: created_at?.toISOString() ?? null, updated_at: updated_at?.toISOString() ?? null,
      })),
      total: 24, page: 1, limit: 10, totalPages: 3,
    });
    assert.equal(query.mock.callCount(), 2);
    const [sql, params] = query.mock.calls[1].arguments;
    assert.match(sql, /JOIN session_states AS ss ON ss.session_id = s.id/);
    assert.match(sql, /WHERE s.user_id = \$1/);
    assert.match(sql, /s.ai_response, s.ai_response_structured, s.selected_choice/);
    assert.match(sql, /ORDER BY created_at DESC NULLS LAST, id DESC/);
    assert.match(sql, /LIMIT \$3 OFFSET \(\(\$2::bigint - 1\) \* \$3::bigint\)/);
    assert.deepEqual(params, [user.id, 1, 10]);
  });

  test('GET /api/sessions передаёт номер страницы и принимает границы размера страницы', async () => {
    const entry = { id: 7, emotions: ['ANXIETY'], created_at: null, updated_at: null, context_text: null, ai_response: null };
    authenticatedQuery(() => ({ rows: [{ ...entry, total: '51' }] }));
    for (const limit of [1, 50]) {
      const response = await fastify.inject({ url: `/api/sessions?page=2&limit=${limit}`, headers });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), {
        sessions: [entry], total: 51, page: 2, limit, totalPages: limit === 1 ? 51 : 2,
      });
      assert.deepEqual(query.mock.calls.at(-1).arguments[1], [user.id, 2, limit]);
    }
  });

  test('GET /api/sessions сохраняет метаданные при пустой истории или странице за пределами списка', async () => {
    for (const total of [0, 3]) {
      authenticatedQuery(() => ({ rows: [{ id: null, total: String(total) }] }));
      const response = await fastify.inject({ url: '/api/sessions?page=9007199254740991', headers });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { sessions: [], total, page: Number.MAX_SAFE_INTEGER, limit: 10, totalPages: 1 });
    }
  });

  test('GET /api/sessions отклоняет параметры вне допустимых границ', async () => {
    for (const params of ['page=0', 'page=-1', 'page=1.5', 'page=9007199254740992', 'page=text',
      'limit=0', 'limit=51', 'limit=2.5', 'limit=text']) {
      const response = await fastify.inject({ url: `/api/sessions?${params}`, headers });
      assert.equal(response.statusCode, 400, params);
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('GET /api/sessions без входа возвращает 401 без чтения истории', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/api/sessions' });
    assert.equal(response.statusCode, 401);
    assert.equal(query.mock.callCount(), 0);
  });

  test('POST /api/sessions возвращает id созданного чекина', async () => {
    authenticatedQuery(() => ({ rows: [{ id: 7 }] }));
    const response = await fastify.inject({ method: 'POST', url: '/api/sessions', headers });
    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), { id: 7 });
    assert.equal(query.mock.callCount(), 2);
    const [sql, params] = query.mock.calls[1].arguments;
    assert.match(sql, /INSERT INTO sessions \(user_id\) VALUES \(\$1\)/);
    assert.deepEqual(params, [user.id]);
  });

  test('DELETE /api/sessions/:id удаляет только чекин текущего владельца', async () => {
    authenticatedQuery((sql, params) => {
      assert.match(sql, /DELETE FROM sessions WHERE id = \$1 AND user_id = \$2 RETURNING id/);
      assert.equal(params[1], user.id);
      return { rowCount: params[0] === 7 ? 1 : 0 };
    });
    const deleted = await fastify.inject({ method: 'DELETE', url: '/api/sessions/7', headers });
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, '');
    assert.deepEqual(query.mock.calls.at(-1).arguments[1], [7, user.id]);
    const unavailable = await fastify.inject({ method: 'DELETE', url: '/api/sessions/8', headers });
    assert.equal(unavailable.statusCode, 404);
    assert.deepEqual(unavailable.json(), { message: 'Сессия не найдена' });
  });

  test('POST /api/sessions/bulk-delete считает только записи, удалённые у владельца', async () => {
    authenticatedQuery((sql, params) => {
      assert.match(sql, /DELETE FROM sessions WHERE user_id = \$1 AND id = ANY\(\$2::integer\[\]\) RETURNING id/);
      assert.equal(params[0], user.id);
      return { rowCount: params[1].includes(7) ? 1 : 0 };
    });
    for (const ids of [[7, 8, 9], [8, 9]]) {
      const response = await fastify.inject({
        method: 'POST', url: '/api/sessions/bulk-delete', headers, payload: { ids },
      });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { deletedCount: ids.includes(7) ? 1 : 0 });
      assert.deepEqual(query.mock.calls.at(-1).arguments[1], [user.id, ids]);
    }
    assert.equal(query.mock.callCount(), 4);
  });

  test('маршруты удаления отклоняют недопустимые идентификаторы и массивы', async () => {
    const uuid = '684fa340-1d3d-4acb-bef5-407227e09d84';
    for (const id of ['0', '-1', '1.5', '2147483648', uuid, 'не-id']) {
      const response = await fastify.inject({ method: 'DELETE', url: '/api/sessions/' + encodeURIComponent(id), headers });
      assert.equal(response.statusCode, 400, id);
    }
    for (const payload of [
      {}, { ids: [] }, { ids: [7, 7] }, { ids: [uuid] }, { ids: ['7'] },
      { ids: [true] }, { ids: [null] }, { ids: [1.5] }, { ids: [2147483648] },
      { ids: '7' }, { ids: Array.from({ length: 51 }, (_, i) => i + 1) },
    ]) {
      const response = await fastify.inject({ method: 'POST', url: '/api/sessions/bulk-delete', headers, payload });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('удаление требует входа и отвергает запрос с другого сайта', async () => {
    for (const request of [
      { method: 'DELETE', url: '/api/sessions/7' },
      { method: 'POST', url: '/api/sessions/bulk-delete', payload: { ids: [7] } },
    ]) {
      assert.equal((await fastify.inject(request)).statusCode, 401);
      const crossOrigin = await fastify.inject({ ...request, headers: { ...headers, origin: 'https://other.example' } });
      assert.equal(crossOrigin.statusCode, 403);
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('сохранение состояний передаёт данные SQL-параметрами', async () => {
    // Текст с SQL-символами остаётся параметром и не попадает в строку запроса.
    const userText = "Тревожно; '); DROP TABLE sessions; --";
    const context = "Мысли скачут.\nТрудно начать задачу с названием 'Черновик'.";
    const saved = { session_id: 7, emotions: ['ANXIETY', 'CHAOS'], user_text: userText, context_text: context };
    mockState(saved);
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', headers,
      payload: { emotions: ['ANXIETY', 'CHAOS'], user_text: userText, context_text: context },
    });
    assert.equal(response.statusCode, 200);
    const { ai_response, ai_response_structured, ...checkin } = response.json();
    assert.deepEqual(checkin, saved);
    assert.equal(ai_response, null);
    assert.deepEqual(ai_response_structured, fallback);
    assert.equal(query.mock.callCount(), 3);
    const [sql, params] = query.mock.calls[1].arguments;
    assert.equal(typeof sql, 'string');
    assert.match(sql, /ai_response = NULL, ai_response_structured = NULL, selected_choice = NULL/);
    assert.match(sql, /INSERT INTO session_states/);
    assert.match(sql, /WHERE id = \$1 AND user_id = \$4/);
    assert.match(sql, /SELECT id, \$2::emotion_type\[\], \$3 FROM checkin/);
    assert.deepEqual(params, [7, ['ANXIETY', 'CHAOS'], userText, user.id, context, true]);
    assert.equal(sql.includes(userText), false);
    assert.equal(sql.includes(context), false);
  });

  test('без ключа сохраняются маркеры и четырёхслойный резервный ответ', async () => {
    const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('Неожиданный вызов DeepSeek'); });
    const saved = { session_id: 7, emotions: ['FROZEN'], user_text: '', context_text: null };
    mockState(saved);
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', headers,
      payload: { emotions: ['FROZEN'], context_text: '  \n' },
    });
    assert.equal(response.statusCode, 200);
    const { ai_response, ai_response_structured, ...checkin } = response.json();
    assert.deepEqual(checkin, saved);
    assert.equal(ai_response, null);
    assert.deepEqual(ai_response_structured, fallback);
    assert.equal(provider.mock.callCount(), 0);
    assert.deepEqual(query.mock.calls[1].arguments[1], [7, ['FROZEN'], '', user.id, null, true]);
  });

  test('файл системного промпта содержит роль Aikiduck и лежит вне публичной статики', async () => {
    const prompt = readFileSync(promptPath, 'utf8').trim();
    assert.ok(prompt.length > 0);
    assert.match(prompt, /\bAikiduck\b/);
    assert.match(prompt, /"invitation": строка, 25–40 слов/);
    const response = await fastify.inject({ method: 'GET', url: '/prompts/deepseek-api-system.md' });
    assert.equal(response.statusCode, 404);
  });

  test('DeepSeek получает маркеры и контекст, а сгенерированный ответ сохраняется', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    const context = 'Трудно открыть черновик.';
    const saved = { session_id: 7, emotions: ['ANXIETY'], user_text: '', context_text: context };
    mockState(saved, answer);
    const content = JSON.stringify({ ...answer, invitation: `  ${answer.invitation}  `, extra: 'Лишнее поле' });
    const provider = mock.method(globalThis, 'fetch', async () =>
      Response.json({ choices: [{ message: { content } }] }));
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', headers,
      payload: { emotions: ['ANXIETY'], context_text: context },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { ...saved, ai_response: null, ai_response_structured: answer });
    assert.equal(provider.mock.callCount(), 1);
    const [url, options] = provider.mock.calls[0].arguments;
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer mock-deepseek-key');
    assert.ok(options.signal instanceof AbortSignal);
    const { model, response_format, messages } = JSON.parse(options.body);
    assert.deepEqual(response_format, { type: 'json_object' });
    assert.equal(model, 'deepseek-flash');
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[0].content, readFileSync(promptPath, 'utf8').trim());
    assert.equal(messages[1].role, 'user');
    assert.deepEqual(JSON.parse(messages[1].content), { emotions: ['ANXIETY'], context_text: context });
    assert.equal(query.mock.callCount(), 3);
    const [sql, params] = query.mock.calls[2].arguments;
    assert.match(sql, /UPDATE sessions SET ai_response_structured = \$3::jsonb/);
    assert.match(sql, /xmin::text = \$4/);
    assert.deepEqual(params, [7, user.id, answer, '12']);
  });

  test('повтор использует сохранённые маркеры и контекст и записывает ответ той же версии', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    const checkin = { ai_response: null, ai_response_structured: null, context_text: 'Сохранённый контекст', emotions: ['AVERSION'], version: '19' };
    authenticatedQuery(sql => sql.includes('SELECT s.ai_response')
      ? { rows: [checkin] }
      : { rows: [{ ai_response_structured: answer }], rowCount: 1 });
    const provider = mock.method(globalThis, 'fetch', async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/retry-ai', headers,
      payload: { context_text: 'Подмена из запроса', emotions: ['SHAME'] },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { ai_response_structured: answer });
    const [select, selectParams] = query.mock.calls[1].arguments;
    assert.match(select, /JOIN session_states AS ss ON ss.session_id = s.id/);
    assert.match(select, /WHERE s.id = \$1 AND s.user_id = \$2/);
    assert.deepEqual(selectParams, [7, user.id]);
    const [update, updateParams] = query.mock.calls[2].arguments;
    assert.match(update, /WHERE id = \$1 AND user_id = \$2 AND xmin::text = \$4\s+AND ai_response IS NULL AND ai_response_structured IS NULL/);
    assert.deepEqual(updateParams, [7, user.id, answer, '19']);
    assert.equal(provider.mock.callCount(), 1);
    const [, options] = provider.mock.calls[0].arguments;
    const { messages, model } = JSON.parse(options.body);
    assert.equal(model, 'deepseek-flash');
    assert.deepEqual(JSON.parse(messages[1].content), { emotions: checkin.emotions, context_text: checkin.context_text });
  });

  test('повтор при ошибке DeepSeek возвращает 502 и не затирает сохранённый чекин', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    authenticatedQuery(() => ({ rows: [{
      ai_response: null, ai_response_structured: null, context_text: null, emotions: ['FROZEN'], version: '19',
    }] }));
    const provider = mock.method(globalThis, 'fetch', async () => { throw new DOMException('Timeout', 'TimeoutError'); });
    for (let i = 0; i < 2; i++) {
      const response = await fastify.inject({ method: 'POST', url: '/api/sessions/7/retry-ai', headers });
      assert.equal(response.statusCode, 502);
    }
    assert.equal(provider.mock.callCount(), 2);
    assert.equal(query.mock.callCount(), 4);
    assert.ok(query.mock.calls.every(call => !call.arguments[0].includes('UPDATE')));
  });

  test('повтор возвращает 409 для готового ответа и 404 для чужого или незавершённого чекина', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    authenticatedQuery((_, [id, userId]) => {
      assert.equal(userId, user.id);
      if (id === 7) return { rows: [{ ai_response: 'Сохранённый ответ', ai_response_structured: null }] };
      if (id === 9) return { rows: [{ ai_response: null, ai_response_structured: answer }] };
      return { rows: [] };
    });
    const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('Неожиданный вызов DeepSeek'); });
    for (const [id, status] of [[7, 409], [8, 404], [9, 409]]) {
      const response = await fastify.inject({ method: 'POST', url: `/api/sessions/${id}/retry-ai`, headers });
      assert.equal(response.statusCode, status);
    }
    assert.equal(provider.mock.callCount(), 0);
    assert.equal(query.mock.callCount(), 6);
  });

  test('повтор защищён авторизацией и проверяет идентификатор чекина', async () => {
    const request = { method: 'POST', url: '/api/sessions/7/retry-ai' };
    assert.equal((await fastify.inject(request)).statusCode, 401);
    assert.equal((await fastify.inject({
      ...request, headers: { ...headers, origin: 'https://other.example' },
    })).statusCode, 403);
    for (const id of ['0', '1.5', '2147483648', '684fa340-1d3d-4acb-bef5-407227e09d84']) {
      assert.equal((await fastify.inject({ ...request, url: `/api/sessions/${id}/retry-ai`, headers })).statusCode, 400);
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('при ошибке или невалидном JSON DeepSeek сохраняется резервный ответ с приглашением', async () => {
    process.env.DEEPSEEK_API_KEY = 'mock-deepseek-key';
    const checkin = { session_id: 7, emotions: ['FROZEN'], user_text: '', context_text: null };
    mockState(checkin);
    const provider = mock.method(globalThis, 'fetch');
    const invalid = [
      '   ',
      '{',
      'null',
      JSON.stringify({ ...answer, validation: undefined }),
      JSON.stringify({ ...answer, mechanism_insight: 2 }),
      JSON.stringify({ ...answer, therapeutic_explanation: '   ' }),
      JSON.stringify(legacyAnswer),
      JSON.stringify({ ...answer, invitation: '   ' }),
      JSON.stringify({ ...answer, invitation: ['Выберите удобный формат'] }),
      JSON.stringify({ ...answer, invitation: null }),
      JSON.stringify({ ...answer, choices: answer.choices.slice(0, 2) }),
      JSON.stringify({ ...answer, choices: [...answer.choices, 'Четвёртый'] }),
      JSON.stringify({ ...answer, choices: ['Шаг', 'Шаг ', 'Пауза'] }),
      JSON.stringify({ ...answer, choices: ['Шаг', false, 'Пауза'] }),
      JSON.stringify({ ...answer, validation: 'Текст\0' }),
      JSON.stringify({ ...answer, validation: '\uD800' }),
    ];
    const failures = [
      async () => new Response(null, { status: 429 }),
      async () => { throw new DOMException('Timeout', 'TimeoutError'); },
      async () => Response.json({ choices: [{
        finish_reason: 'length', message: { content: JSON.stringify(answer) },
      }] }),
      ...invalid.map(content => async () => Response.json({ choices: [{ message: { content } }] })),
    ];
    for (const fail of failures) {
      provider.mock.mockImplementation(fail);
      const response = await fastify.inject({
        method: 'POST', url: '/api/sessions/7/state', headers, payload: { emotions: ['FROZEN'] },
      });
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { ...checkin, ai_response: null, ai_response_structured: fallback });
      assert.deepEqual(query.mock.calls.at(-1).arguments[1], [7, user.id, fallback, '12']);
    }
    assert.equal(provider.mock.callCount(), failures.length);
    const { messages } = JSON.parse(provider.mock.calls[0].arguments[1].body);
    assert.deepEqual(JSON.parse(messages[1].content), { emotions: ['FROZEN'] });
    assert.equal(fallback.choices.length, 3);
    assert.ok(fallback.invitation.trim());
  });

  test('выбор сохраняется параметризованным запросом с проверкой владельца и вариантов ответа', async () => {
    const choice = answer.choices[2];
    authenticatedQuery(() => ({ rows: [{ selected_choice: choice }] }));
    const response = await fastify.inject({
      method: 'PATCH', url: '/api/sessions/7/choice', headers, payload: { choice },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { selected_choice: choice });
    const [sql, params] = query.mock.calls[1].arguments;
    assert.match(sql, /UPDATE sessions SET selected_choice = \$3/);
    assert.match(sql, /WHERE id = \$1 AND user_id = \$2 AND \(ai_response_structured->'choices'\) \? \$3::text/);
    assert.deepEqual(params, [7, user.id, choice]);
  });

  test('выбор отклоняется для чужого чекина и для варианта вне сохранённого ответа', async () => {
    authenticatedQuery((_, [id]) => ({ rows: id === 7 ? [{ selected_choice: null }] : [] }));
    for (const [id, status] of [[7, 400], [8, 404]]) {
      const response = await fastify.inject({
        method: 'PATCH', url: `/api/sessions/${id}/choice`, headers, payload: { choice: 'Другой вариант' },
      });
      assert.equal(response.statusCode, status);
    }
  });

  test('выбор требует входа, корректного id, своего origin и непустой строки', async () => {
    const request = { method: 'PATCH', url: '/api/sessions/7/choice', payload: { choice: answer.choices[2] } };
    assert.equal((await fastify.inject(request)).statusCode, 401);
    assert.equal((await fastify.inject({
      ...request, headers: { ...headers, origin: 'https://other.example' },
    })).statusCode, 403);
    assert.equal((await fastify.inject({ ...request, headers, url: '/api/sessions/0/choice' })).statusCode, 400);
    for (const choice of [undefined, null, 42, ['Пауза'], '', '   ', 'пауза\0']) {
      assert.equal((await fastify.inject({ ...request, headers, payload: { choice } })).statusCode, 400);
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('слишком длинный контекст и значения другого типа отклоняются без записи в БД', async () => {
    for (const context_text of ['я'.repeat(4001), 42, false, {}, ['текст'], 'текст\0']) {
      const response = await fastify.inject({
        method: 'POST', url: '/api/sessions/7/state', headers,
        payload: { emotions: ['FROZEN'], context_text },
      });
      assert.equal(response.statusCode, 400);
    }
    assert.equal(query.mock.callCount(), 0);
  });

  test('неправильный выбор отклоняется до вызова query', async () => {
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', headers, payload: { emotions: [] },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(query.mock.callCount(), 0);
  });

  test('чужой или отсутствующий чекин возвращает 404', async () => {
    authenticatedQuery(() => ({ rows: [] }));
    const response = await fastify.inject({
      method: 'POST', url: '/api/sessions/7/state', headers, payload: { emotions: ['FROZEN'] },
    });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), { message: 'Сессия не найдена' });
    assert.equal(query.mock.callCount(), 2);
  });

  test('сбой БД возвращает 500 без утечки деталей, сервер продолжает работать', async () => {
    authenticatedQuery(() => {
      throw new Error('Служебные детали подключения к БД');
    });
    // Покрываем общий обработчик и проброс ошибки из сохранения состояний.
    for (const request of [
      { method: 'POST', url: '/api/sessions', headers },
      { method: 'POST', url: '/api/sessions/7/state', headers, payload: { emotions: ['FROZEN'] } },
    ]) {
      const response = await fastify.inject(request);
      assert.equal(response.statusCode, 500);
      assert.deepEqual(response.json(), {
        message: 'Не удалось сохранить данные. Попробуйте ещё раз.',
      });
    }
    assert.equal(query.mock.callCount(), 4);
    const health = await fastify.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
  });
});

describe('Вход через Google', { concurrency: false }, () => {
  let db;
  let google;

  beforeEach(() => {
    db = mock.method(pool, 'query', async () => { throw new Error('Неожиданный SQL'); });
    google = mock.method(globalThis, 'fetch', async () => { throw new Error('Неожиданный вызов Google'); });
  });
  afterEach(() => mock.restoreAll());

  async function begin() {
    const response = await fastify.inject('/api/auth/google');
    return { response, url: new URL(response.headers.location), flow: response.cookies[0] };
  }

  function callback(url, flow, state = url.searchParams.get('state')) {
    return fastify.inject({
      method: 'GET', url: '/api/auth/google/callback?' + new URLSearchParams({ code: 'test-code', state }),
      headers: { cookie: flow.name + '=' + flow.value },
    });
  }

  test('гость не может получить профиль или записать чекин', async () => {
    for (const request of [
      { method: 'GET', url: '/api/auth/me' },
      { method: 'POST', url: '/api/sessions' },
      { method: 'POST', url: '/api/sessions/7/state', payload: { emotions: ['ANXIETY'] } },
    ]) {
      const response = await fastify.inject(request);
      assert.equal(response.statusCode, 401);
    }
    assert.equal(db.mock.callCount(), 0);
  });

  test('OAuth проверяет state, подпись и срок действия до обращения к Google', async () => {
    const { url, flow } = await begin();
    const tampered = { ...flow, value: (flow.value[0] === 'a' ? 'b' : 'a') + flow.value.slice(1) };
    const payload = Buffer.from(JSON.stringify({
      state: url.searchParams.get('state'), verifier: 'expired', expiresAt: Date.now() - 1,
    })).toString('base64url');
    const signature = createHmac('sha256', process.env.SESSION_SECRET).update('oauth:' + payload).digest('base64url');
    const expired = { ...flow, value: payload + '.' + signature };
    for (const attempt of [await callback(url, flow, 'неверный state'), await callback(url, tampered), await callback(url, expired)]) {
      assert.equal(attempt.statusCode, 303);
      assert.equal(attempt.headers.location, '/?auth=failed');
      assert.equal(attempt.cookies[0].maxAge, 0);
    }
    assert.equal(google.mock.callCount(), 0);
    assert.equal(db.mock.callCount(), 0);
  });

  test('OAuth создаёт сессию, профиль доступен повторно, а выход отзывает cookie', async () => {
    const { response, url, flow } = await begin();
    assert.equal(response.statusCode, 302);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('prompt'), 'select_account');
    assert.equal(url.searchParams.get('redirect_uri'), process.env.GOOGLE_CALLBACK_URL);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(flow.name, '__Host-aikiduck-oauth');
    assert.equal(flow.httpOnly, true);
    assert.equal(flow.secure, true);
    assert.equal(flow.sameSite, 'Lax');
    assert.equal(flow.maxAge, 600);

    google.mock.mockImplementation(async (endpoint, options) => {
      if (endpoint === 'https://oauth2.googleapis.com/token') {
        assert.equal(options.body.get('code'), 'test-code');
        assert.equal(options.body.get('redirect_uri'), process.env.GOOGLE_CALLBACK_URL);
        const codeChallenge = createHash('sha256').update(options.body.get('code_verifier')).digest('base64url');
        assert.equal(codeChallenge, url.searchParams.get('code_challenge'));
        return Response.json({ access_token: 'mock-access-token' });
      }
      assert.equal(endpoint, 'https://openidconnect.googleapis.com/v1/userinfo');
      assert.equal(options.headers.Authorization, 'Bearer mock-access-token');
      return Response.json({ sub: 'google-123', email: user.email, email_verified: true, name: user.name });
    });

    let storedHash;
    db.mock.mockImplementation(async (sql, params) => {
      if (sql.includes('INSERT INTO users')) {
        assert.match(sql, /ON CONFLICT \(google_id\)/);
        assert.match(sql, /INSERT INTO auth_sessions/);
        assert.deepEqual(params.slice(0, 4), ['google-123', user.email, user.name, null]);
        assert.equal(params[5], 604800);
        storedHash = params[4];
        return { rows: [] };
      }
      if (sql.startsWith('DELETE FROM auth_sessions')) {
        assert.deepEqual(params, [storedHash]);
        storedHash = undefined;
        return { rows: [] };
      }
      assert.match(sql, /s.expires_at > CURRENT_TIMESTAMP/);
      return { rows: params[0] === storedHash ? [user] : [] };
    });

    const result = await callback(url, flow);
    assert.equal(result.statusCode, 303);
    assert.equal(result.headers.location, '/');
    assert.equal(result.cookies[0].maxAge, 0);
    const session = result.cookies[1];
    assert.equal(session.name, '__Host-aikiduck-session');
    assert.equal(session.secure, true);
    assert.equal(session.httpOnly, true);
    assert.equal(session.sameSite, 'Lax');
    assert.equal(session.maxAge, 604800);
    assert.notEqual(storedHash, session.value);
    const headers = { cookie: session.name + '=' + session.value };
    for (let i = 0; i < 2; i++) {
      const me = await fastify.inject({ url: '/api/auth/me', headers });
      assert.equal(me.statusCode, 200);
      assert.equal(me.headers['cache-control'], 'no-store');
      assert.deepEqual(me.json(), user);
    }

    const blocked = await fastify.inject({
      method: 'POST', url: '/api/auth/logout', headers: { ...headers, origin: 'https://other.example.test' },
    });
    assert.equal(blocked.statusCode, 403);
    const logout = await fastify.inject({ method: 'POST', url: '/api/auth/logout', headers });
    assert.equal(logout.statusCode, 204);
    assert.equal(logout.cookies[0].maxAge, 0);
    assert.equal((await fastify.inject({ url: '/api/auth/me', headers })).statusCode, 401);
    assert.equal((await fastify.inject({ method: 'POST', url: '/api/auth/logout' })).statusCode, 204);
  });

  test('провайдер без подтверждённого email не создаёт сессию', async () => {
    const { url, flow } = await begin();
    google.mock.mockImplementation(async endpoint => endpoint.endsWith('/token') ?
      Response.json({ access_token: 'mock-token' }) :
      Response.json({ sub: 'google-123', email: user.email, email_verified: false }));
    const response = await callback(url, flow);
    assert.equal(response.headers.location, '/?auth=failed');
    assert.equal(response.cookies.length, 1);
    assert.equal(db.mock.callCount(), 0);
  });
});

after(async () => {
  // Один экземпляр Fastify и его пул обслуживают оба набора тестов.
  await fastify.close();
});
