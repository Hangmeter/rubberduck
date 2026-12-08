const { test, before, after, mock } = require('node:test');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { support: { fallback } } = require('../public/locales/ru.json');
if (!process.env.DATABASE_URL) throw new Error('Укажите DATABASE_URL отдельной тестовой базы');
delete process.env.DEEPSEEK_API_KEY;
Object.assign(process.env, {
  GOOGLE_CLIENT_ID: 'integration-client',
  GOOGLE_CLIENT_SECRET: 'integration-client-secret',
  GOOGLE_CALLBACK_URL: 'https://aikiduck.test/api/auth/google/callback',
  SESSION_SECRET: 'test-secret-used-only-for-integration',
});
const app = require('../server');
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const ids = [];
const users = [];
let headers;
let otherHeaders;

async function login() {
  const identity = randomUUID();
  const provider = mock.method(globalThis, 'fetch', async endpoint => endpoint.endsWith('/token') ?
    Response.json({ access_token: 'mock-token' }) :
    Response.json({ sub: identity, email: identity + '@example.test', email_verified: true }));
  try {
    const start = await app.inject('/api/auth/google');
    const state = new URL(start.headers.location).searchParams.get('state');
    const callback = await app.inject({
      url: '/api/auth/google/callback?' + new URLSearchParams({ state, code: 'mock-code' }),
      cookies: { [start.cookies[0].name]: start.cookies[0].value },
    });
    assert.equal(callback.statusCode, 303);
    assert.equal(callback.headers.location, '/');
    const session = callback.cookies[1];
    const headers = { cookie: session.name + '=' + session.value };
    const me = await app.inject({ url: '/api/auth/me', headers });
    assert.equal(me.statusCode, 200);
    users.push(me.json().id);
    return headers;
  } finally {
    provider.mock.restore();
  }
}

before(async () => {
  headers = await login();
  otherHeaders = await login();
});

after(async () => {
  await db.query('DELETE FROM sessions WHERE id = ANY($1::integer[])', [ids]);
  await db.query('DELETE FROM users WHERE id = ANY($1::integer[])', [users]);
  await db.end();
  await app.close();
});

test('чекин сохраняется в PostgreSQL и повторный запрос обновляет одну запись', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/sessions', headers });
  assert.equal(created.statusCode, 201);
  const { id } = created.json();
  ids.push(id);
  const text = "Не могу начать; '); DROP TABLE sessions; --";
  const url = `/api/sessions/${id}/state`;
  const choiceUrl = `/api/sessions/${id}/choice`;
  const context = '  Кажется, мысли разбегаются.\n'.padEnd(4000, 'я');
  let response = await app.inject({ method: 'POST', url, headers, payload: {
    emotions: ['ANXIETY', 'CHAOS', 'GUILT', 'FATIGUE'], user_text: text, context_text: context,
  } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().user_text, text);
  assert.equal(response.json().context_text, context);
  assert.deepEqual(response.json().ai_response_structured, fallback);
  const choice = fallback.choices[2];
  const choose = (headers, choice) => app.inject({ method: 'PATCH', url: choiceUrl, headers, payload: { choice } });
  assert.equal((await choose(otherHeaders, choice)).statusCode, 404);
  assert.equal((await choose(headers, 'Другой вариант')).statusCode, 400);
  const selected = await choose(headers, choice);
  assert.equal(selected.statusCode, 200);
  assert.deepEqual(selected.json(), { selected_choice: choice });
  const history = await app.inject({ url: '/api/sessions', headers });
  const entry = history.json().sessions.find(entry => entry.id === id);
  assert.deepEqual(entry.ai_response_structured, fallback);
  assert.equal(entry.selected_choice, choice);
  let result = await db.query('SELECT emotion::text[] AS emotion, user_text FROM session_states WHERE session_id = $1', [id]);
  assert.deepEqual(result.rows[0].emotion, ['ANXIETY', 'CHAOS', 'GUILT', 'FATIGUE']);
  assert.equal(result.rows[0].user_text, text);
  response = await app.inject({ method: 'POST', url, headers, payload: { emotions: ['FROZEN'] } });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().emotions, ['FROZEN']);
  assert.equal(response.json().user_text, '');
  assert.equal(response.json().context_text, context);
  result = await db.query('SELECT count(*)::int AS count FROM session_states WHERE session_id = $1', [id]);
  assert.equal(result.rows[0].count, 1);
  const owner = await db.query('SELECT user_id, selected_choice FROM sessions WHERE id = $1', [id]);
  assert.deepEqual(owner.rows[0], { user_id: users[0], selected_choice: null });
  const foreign = await app.inject({
    method: 'POST', url, headers: otherHeaders, payload: { emotions: ['SHAME'], context_text: null },
  });
  assert.equal(foreign.statusCode, 404);
  const unchanged = await db.query('SELECT emotion::text[] AS emotion FROM session_states WHERE session_id = $1', [id]);
  assert.deepEqual(unchanged.rows[0].emotion, ['FROZEN']);
  const checkin = await db.query('SELECT context_text FROM sessions WHERE id = $1', [id]);
  assert.equal(checkin.rows[0].context_text, context);
  response = await app.inject({ method: 'POST', url, headers, payload: { emotions: ['FROZEN'], context_text: '' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().context_text, null);
  const cleared = await db.query('SELECT context_text FROM sessions WHERE id = $1', [id]);
  assert.equal(cleared.rows[0].context_text, null);
});

test('ответ запоздавшего запроса не перезаписывает ответ на новый контекст', async t => {
  process.env.DEEPSEEK_API_KEY = 'test-key';
  t.after(() => delete process.env.DEEPSEEK_API_KEY);
  const created = await app.inject({ method: 'POST', url: '/api/sessions', headers });
  assert.equal(created.statusCode, 201);
  const { id } = created.json();
  ids.push(id);

  let providerStarted;
  let finishEarlier;
  const earlierStarted = new Promise(resolve => { providerStarted = resolve; });
  const earlierResponse = new Promise(resolve => { finishEarlier = resolve; });
  const newAnswer = { ...fallback, validation: 'Ответ на новый контекст' };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { messages } = JSON.parse(options.body);
    const { context_text } = JSON.parse(messages[1].content);
    if (context_text === 'Первый вариант') {
      providerStarted();
      return earlierResponse;
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(newAnswer) } }] });
  });
  const save = context_text => app.inject({
    method: 'POST', url: `/api/sessions/${id}/state`, headers,
    payload: { emotions: ['ANXIETY'], context_text },
  });
  const earlier = save('Первый вариант');
  try {
    // Продолжаем только когда первый запрос сохранился и ожидает провайдера.
    await Promise.race([earlierStarted, earlier.then(() => assert.fail('DeepSeek не вызван'))]);
    const newer = await save('Новый вариант');
    assert.equal(newer.statusCode, 200);
    assert.deepEqual(newer.json().ai_response_structured, newAnswer);
  } finally {
    finishEarlier(Response.json({ choices: [{ message: { content: JSON.stringify(fallback) } }] }));
    await earlier;
  }
  assert.equal((await earlier).json().ai_response_structured, null);
  const { rows } = await db.query('SELECT context_text, ai_response_structured FROM sessions WHERE id = $1', [id]);
  assert.deepEqual(rows[0], { context_text: 'Новый вариант', ai_response_structured: newAnswer });
});

test('JSON Schema отклоняет некорректный выбор до записи в базу', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/sessions', headers });
  const { id } = created.json(); ids.push(id);
  for (const payload of [
    {}, { emotions: [] }, { emotions: ['UNKNOWN'] },
    { emotions: ['ANXIETY', 'ANXIETY'] }, { emotions: 'ANXIETY' },
    { emotions: ['ANXIETY', 'CHAOS', 'GUILT', 'FATIGUE', 'FROZEN'] },
    { emotions: ['ANXIETY'], user_text: 'x'.repeat(1001) },
  ]) {
    const response = await app.inject({ method: 'POST', url: `/api/sessions/${id}/state`, headers, payload });
    assert.equal(response.statusCode, 400, JSON.stringify(payload));
  }
  const result = await db.query('SELECT count(*)::int AS count FROM session_states WHERE session_id = $1', [id]);
  assert.equal(result.rows[0].count, 0);
  for (const invalid of ['0', '-1', 'abc', '2147483648']) {
    const response = await app.inject({ method: 'POST', url: `/api/sessions/${invalid}/state`, headers, payload: { emotions: ['SHAME'] } });
    assert.equal(response.statusCode, 400);
  }
});

test('отсутствующая сессия возвращает 404', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/sessions', headers });
  const { id } = created.json();
  await db.query('DELETE FROM sessions WHERE id = $1', [id]);
  const response = await app.inject({ method: 'POST', url: `/api/sessions/${id}/state`, headers, payload: { emotions: ['SHAME'] } });
  assert.equal(response.statusCode, 404);
});

test('выход отзывает сохранённую сессию только текущего аккаунта', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/auth/logout', headers });
  assert.equal(response.statusCode, 204);
  assert.equal((await app.inject({ url: '/api/auth/me', headers })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/auth/me', headers: otherHeaders })).statusCode, 200);
});
