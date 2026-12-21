const { readFileSync } = require('node:fs');
const path = require('node:path');

// Загружаем промпт при старте, чтобы обнаружить ошибку до приёма запросов.
const promptPath = path.join(__dirname, 'prompts', 'deepseek-api-system.md');
const supportPrompt = readFileSync(promptPath, 'utf8').trim();
if (!supportPrompt) throw new Error(`Системный промпт DeepSeek пуст: ${promptPath}`);

// Сохраняем преобразование id в число, но не превращаем одиночную строку в массив.
const fastify = require('fastify')({
  logger: {
    serializers: {
      // Не записываем одноразовый код Google из параметров callback в лог.
      req(request) {
        return { method: request.method, url: request.url?.split('?')[0], remoteAddress: request.ip };
      },
    },
  },
  ajv: { customOptions: { coerceTypes: true } },
});
const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const { Pool } = require('pg');

// Один пул переиспользуется всеми запросами и закрывается вместе с сервером.
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
fastify.addHook('onClose', async () => pool.end());

fastify.register(require('@fastify/static'), {
  root: path.join(__dirname, 'public'),
  prefix: '/',
});

fastify.get('/api/health', async () => {
  return { status: 'OK', message: 'Aikiduck backend is running' };
});

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL, SESSION_SECRET } = process.env;
const callbackPath = '/api/auth/google/callback';
const callback = URL.canParse(GOOGLE_CALLBACK_URL) ? new URL(GOOGLE_CALLBACK_URL) : null;
const authConfigured = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && SESSION_SECRET &&
  Buffer.byteLength(SESSION_SECRET) >= 32 && callback?.protocol === 'https:' &&
  callback.pathname === callbackPath && !callback.search && !callback.hash &&
  !callback.username && !callback.password);
const flowCookie = '__Host-aikiduck-oauth';
const sessionCookie = '__Host-aikiduck-session';
const flowSeconds = 600;
const sessionSeconds = 7 * 24 * 60 * 60;

function readCookie(request, name) {
  const prefix = `${name}=`;
  return request.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
}

function setCookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function digest(purpose, value) {
  return createHmac('sha256', SESSION_SECRET).update(`${purpose}:`).update(value).digest('base64url');
}

function readOAuthFlow(request) {
  const value = readCookie(request, flowCookie);
  if (!value || !/^[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const [encoded, signature] = value.split('.');
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(digest('oauth', encoded)))) return null;
  const flow = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  return flow.expiresAt > Date.now() ? flow : null;
}

function sessionHash(request) {
  const token = readCookie(request, sessionCookie);
  return authConfigured && token && /^[A-Za-z0-9_-]{43}$/.test(token) ? digest('session', token) : null;
}

function checkOrigin(request, reply) {
  if (['POST', 'PATCH', 'DELETE'].includes(request.method) && request.headers.origin && request.headers.origin !== callback?.origin) {
    return reply.code(403).send({ message: 'Запрос с другого сайта не поддерживается.' });
  }
}

fastify.decorateRequest('user', null);
async function requireUser(request, reply) {
  reply.header('Cache-Control', 'no-store');
  if (checkOrigin(request, reply)) return reply;
  const tokenHash = sessionHash(request);
  if (tokenHash) {
    const { rows } = await pool.query(`
      SELECT u.id, u.email, u.name, u.avatar_url
      FROM auth_sessions AS s JOIN users AS u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > CURRENT_TIMESTAMP
    `, [tokenHash]);
    request.user = rows[0] || null;
  }
  if (!request.user) return reply.code(401).send({ message: 'Войдите через Google, чтобы продолжить.' });
}

fastify.get('/api/auth/google', async (request, reply) => {
  reply.header('Cache-Control', 'no-store');
  if (!authConfigured) {
    return reply.code(503).send({ message: 'Вход через Google пока недоступен.' });
  }
  // Подписанный короткоживущий state привязывает callback к браузеру. PKCE защищает код обмена.
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const encoded = Buffer.from(JSON.stringify({ state, verifier, expiresAt: Date.now() + flowSeconds * 1000 }))
    .toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: callback.href, response_type: 'code',
    scope: 'openid email profile', state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    // Google показывает выбор аккаунта даже при активной сессии в браузере.
    prompt: 'select_account',
  });
  return reply.header('Set-Cookie', setCookie(flowCookie, `${encoded}.${digest('oauth', encoded)}`, flowSeconds))
    .redirect(url.href);
});

async function googleProfile(code, verifier) {
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      code, code_verifier: verifier, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: callback.href, grant_type: 'authorization_code',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) throw new Error('Google отклонил обмен кода');
  const { access_token: accessToken } = await tokenResponse.json();
  if (typeof accessToken !== 'string' || !accessToken) throw new Error('Google не вернул токен доступа');

  const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!profileResponse.ok) throw new Error('Google не вернул профиль');
  const profile = await profileResponse.json();
  if (typeof profile.sub !== 'string' || !profile.sub || typeof profile.email !== 'string' ||
      !profile.email || profile.email_verified !== true) {
    throw new Error('В профиле Google отсутствует идентификатор или подтверждённый email');
  }
  return profile;
}

fastify.get(callbackPath, async (request, reply) => {
  reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
  if (!authConfigured) {
    return reply.code(503).send({ message: 'Вход через Google пока недоступен.' });
  }
  const clearFlow = setCookie(flowCookie, '', 0);
  const flow = readOAuthFlow(request);
  const { state, code, error } = request.query;
  if (!flow || flow.state !== state || error || typeof code !== 'string' || !code) {
    return reply.header('Set-Cookie', clearFlow).redirect('/?auth=failed', 303);
  }

  let profile;
  try {
    profile = await googleProfile(code, flow.verifier);
  } catch {
    request.log.warn('Вход через Google не завершён');
    return reply.header('Set-Cookie', clearFlow).redirect('/?auth=failed', 303);
  }

  const sessionToken = randomBytes(32).toString('base64url');
  // Сопоставляем аккаунты по sub. Создание профиля и сессии происходит атомарно.
  await pool.query(`
    WITH account AS (
      INSERT INTO users (google_id, email, name, avatar_url)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (google_id) DO UPDATE
      SET email = EXCLUDED.email, name = EXCLUDED.name, avatar_url = EXCLUDED.avatar_url
      RETURNING id
    ), expired AS (
      DELETE FROM auth_sessions WHERE expires_at <= CURRENT_TIMESTAMP
    )
    INSERT INTO auth_sessions (user_id, token_hash, expires_at)
    SELECT id, $5, CURRENT_TIMESTAMP + make_interval(secs => $6::integer) FROM account
  `, [profile.sub, profile.email, typeof profile.name === 'string' ? profile.name : null,
    typeof profile.picture === 'string' ? profile.picture : null, digest('session', sessionToken), sessionSeconds]);
  return reply.header('Set-Cookie', [clearFlow, setCookie(sessionCookie, sessionToken, sessionSeconds)])
    .redirect('/', 303);
});

fastify.get('/api/auth/me', { preHandler: requireUser }, async request => request.user);

fastify.post('/api/auth/logout', async (request, reply) => {
  reply.header('Cache-Control', 'no-store');
  if (checkOrigin(request, reply)) return reply;
  const tokenHash = sessionHash(request);
  // Удаляем серверную сессию, чтобы повторно использовать её cookie было невозможно.
  if (tokenHash) await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
  return reply.header('Set-Cookie', setCookie(sessionCookie, '', 0)).code(204).send();
});

const emotions = [
  'ANXIETY', 'GUILT', 'SHAME', 'FATIGUE', 'CHAOS',
  'AVERSION', 'APATHY', 'IRRITATION', 'FROZEN', 'PERFECTIONISM',
];
const emotionsSchema = {
  type: 'array', minItems: 1, maxItems: 4, uniqueItems: true,
  items: { type: 'string', enum: emotions },
};
const contextSchema = { type: ['string', 'null'], maxLength: 4000, pattern: '^[^\\u0000]*$' };
const sessionIdSchema = { type: 'integer', minimum: 1, maximum: 2147483647 };
const sessionParamsSchema = { type: 'object', required: ['id'], properties: { id: sessionIdSchema } };

const { support: { fallback: fallbackSupport }, promptCompare } = require('./public/locales/ru.json');
const activeSupportRetries = new Set();

async function requestDeepSeek(key, prompt, checkin, jsonMode) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      max_tokens: 1200,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify(checkin) },
      ],
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) return null;
  const choice = (await response.json()).choices?.[0];
  const content = choice?.message?.content;
  return choice?.finish_reason !== 'length' && isSupportText(content) ? content : null;
}

function parseSupport(content) {
  const answer = JSON.parse(content);
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
  const { validation, mechanism_insight, therapeutic_explanation, choices, invitation } = answer;
  if (!Array.isArray(choices) || choices.length !== 3 ||
      ![validation, mechanism_insight, therapeutic_explanation, invitation, ...choices].every(isSupportText)) {
    return null;
  }
  const options = choices.map(option => option.trim());
  if (new Set(options).size !== 3) return null;
  return {
    validation: validation.trim(),
    mechanism_insight: mechanism_insight.trim(),
    therapeutic_explanation: therapeutic_explanation.trim(),
    choices: options,
    invitation: invitation.trim(),
  };
}

async function generateSupport(emotions, context, log) {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) return null;

  // Передаём только маркеры и текст из текущей формы, без данных аккаунта.
  const checkin = context ? { emotions, context_text: context } : { emotions };
  try {
    const answer = parseSupport(await requestDeepSeek(key, supportPrompt, checkin, true));
    if (answer) return answer;
    log.warn('DeepSeek не вернул полный ответ');
  } catch {
    log.warn('Не удалось получить ответ от DeepSeek');
  }
  return null;
}

function isPgText(value) {
  return typeof value === 'string' && !/[\0\uD800-\uDFFF]/u.test(value);
}

function isSupportText(value) {
  return isPgText(value) && value.trim().length > 0;
}

function parseExperimentalParagraphs(content) {
  let answer;
  try {
    answer = JSON.parse(content);
  } catch {
    // Произвольный текст является допустимым ответом экспериментального промпта.
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    return content.split(/\r\n?|\n/).filter(isSupportText).map(text => text.trim());
  }

  const { validation, mechanism_insight, therapeutic_explanation, choices, invitation, ...other } = answer;
  return [validation, mechanism_insight, therapeutic_explanation,
    ...(Array.isArray(choices) ? choices : []), invitation, ...Object.values(other)]
    .filter(isSupportText).map(text => text.trim());
}

async function compareResponse(key, prompt, checkin, jsonMode) {
  if (!key) throw new Error(promptCompare.providerUnavailable);
  const content = await requestDeepSeek(key, prompt, checkin, jsonMode);
  if (!content) throw new Error(promptCompare.providerError);
  const answer = jsonMode ? parseSupport(content) : null;
  const paragraphs = jsonMode
    ? Object.values(answer ?? {}).flat()
    : parseExperimentalParagraphs(content);
  if (!paragraphs.length) throw new Error(promptCompare.providerError);
  return paragraphs;
}

fastify.get('/api/prompt-compare/default', { preHandler: requireUser }, async () => ({
  prompt_b_text: supportPrompt,
}));

fastify.post('/api/prompt-compare', {
  async preValidation(request, reply) {
    const { prompt_b_text, context_text, session_id } = request.body ?? {};
    if (!isSupportText(prompt_b_text) || (context_text != null && !isPgText(context_text)) ||
        (session_id !== undefined && !Number.isInteger(session_id))) {
      return reply.code(400).send({ message: 'Проверьте промпт, контекст и идентификатор чекина.' });
    }
  },
  preHandler: requireUser,
  schema: {
    body: {
      type: 'object',
      required: ['emotions', 'prompt_b_text'],
      properties: {
        emotions: emotionsSchema,
        context_text: contextSchema,
        prompt_b_text: { type: 'string', minLength: 1, maxLength: 16000 },
        session_id: sessionIdSchema,
      },
    },
  },
}, async (request, reply) => {
  const { emotions, context_text, prompt_b_text, session_id = null } = request.body;
  const userId = request.user.id;
  if (session_id !== null) {
    const { rows } = await pool.query('SELECT id FROM sessions WHERE id = $1 AND user_id = $2', [session_id, userId]);
    if (!rows.length) return reply.code(404).send({ message: 'Сессия не найдена' });
  }
  const checkin = context_text?.trim() ? { emotions, context_text } : { emotions };
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  // Сохраняем результат каждой колонки независимо от сбоя другой.
  const outcomes = await Promise.allSettled([
    compareResponse(key, supportPrompt, checkin, true),
    compareResponse(key, prompt_b_text, checkin, false),
  ]);
  const results = outcomes.map(outcome => {
    if (outcome.status === 'fulfilled') return { paragraphs: outcome.value, error: null };
    const error = !key ? promptCompare.providerUnavailable
      : outcome.reason?.name === 'TimeoutError' ? promptCompare.providerTimeout : promptCompare.providerError;
    return { paragraphs: [], error };
  });

  const [a, b] = results;
  const swapped = randomInt(2) === 1;
  const displayOrder = swapped ? ['B', 'A'] : ['A', 'B'];
  // Если связанный чекин удалён во время генерации, сохраняем сравнение без ссылки.
  const { rows: [{ id }] } = await pool.query(`
    INSERT INTO prompt_comparisons (
      user_id, session_id, prompt_a_text, prompt_b_text, response_a_paragraphs,
      response_b_paragraphs, display_order, error_a, error_b
    )
    VALUES (
      $1, (SELECT id FROM sessions WHERE id = $2 AND user_id = $1 FOR KEY SHARE),
      $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9
    )
    RETURNING id
  `, [userId, session_id, supportPrompt, prompt_b_text, JSON.stringify(a.paragraphs),
    JSON.stringify(b.paragraphs), displayOrder, a.error, b.error]);

  const [left, right] = swapped ? [b, a] : [a, b];
  return reply.code(201).send({
    id, left_paragraphs: left.paragraphs, right_paragraphs: right.paragraphs,
    left_error: left.error, right_error: right.error,
  });
});

fastify.patch('/api/prompt-compare/:id/verdict', {
  async preValidation(request, reply) {
    const comment = request.body?.comment;
    if (comment != null && !isPgText(comment)) {
      return reply.code(400).send({ message: 'Комментарий должен быть текстом.' });
    }
  },
  preHandler: requireUser,
  schema: {
    params: sessionParamsSchema,
    body: {
      type: 'object',
      required: ['verdict'],
      properties: {
        verdict: { type: 'string', enum: ['LEFT', 'RIGHT', 'TIE', 'BOTH_BAD'] },
        comment: { type: ['string', 'null'], maxLength: 2000 },
      },
    },
  },
}, async (request, reply) => {
  const { verdict, comment } = request.body;
  // Раскрываем порядок только после записи вердикта владельцем сравнения.
  const { rows: [saved] } = await pool.query(`
    UPDATE prompt_comparisons
    SET verdict = $3, comment = $4, rated_at = CURRENT_TIMESTAMP
    WHERE id = $1 AND user_id = $2
    RETURNING verdict, comment, rated_at, display_order
  `, [request.params.id, request.user.id, verdict, comment?.trim() || null]);
  if (!saved) return reply.code(404).send({ message: 'Сравнение не найдено.' });
  return saved;
});

async function saveSupport(id, userId, answer, version) {
  // Ответ можно записать только в ту версию чекина, для которой он был запрошен.
  const { rows } = await pool.query(`
    UPDATE sessions SET ai_response_structured = $3::jsonb
    WHERE id = $1 AND user_id = $2 AND xmin::text = $4
      AND ai_response IS NULL AND ai_response_structured IS NULL
    RETURNING ai_response_structured
  `, [id, userId, answer, version]);
  return rows[0]?.ai_response_structured;
}

fastify.post('/api/sessions/:id/retry-ai', {
  preHandler: requireUser,
  schema: { params: sessionParamsSchema },
}, async (request, reply) => {
  const { id } = request.params;
  const userId = request.user.id;
  const retryKey = `${userId}:${id}`;
  // Двойное нажатие или вторая вкладка не должны повторно вызывать DeepSeek.
  if (activeSupportRetries.has(retryKey)) {
    return reply.code(409).send({ message: 'Ответ уже готовится.' });
  }
  activeSupportRetries.add(retryKey);
  try {
    const { rows: [checkin] } = await pool.query(`
      SELECT s.ai_response, s.ai_response_structured, s.context_text, s.xmin::text AS version,
             ss.emotion::text[] AS emotions
      FROM sessions AS s JOIN session_states AS ss ON ss.session_id = s.id
      WHERE s.id = $1 AND s.user_id = $2
    `, [id, userId]);
    if (!checkin) return reply.code(404).send({ message: 'Сессия не найдена' });
    if (checkin.ai_response !== null || checkin.ai_response_structured !== null) {
      return reply.code(409).send({ message: 'Ответ уже сохранён.' });
    }

    const answer = await generateSupport(checkin.emotions, checkin.context_text, request.log);
    if (!answer) return reply.code(502).send({ message: 'Айки-утка пока не смогла ответить. Можно попробовать позже.' });

    const saved = await saveSupport(id, userId, answer, checkin.version);
    if (!saved) return reply.code(409).send({ message: 'Чекин изменился во время подготовки ответа.' });
    return { ai_response_structured: saved };
  } finally {
    activeSupportRetries.delete(retryKey);
  }
});

fastify.get('/api/sessions', {
  preHandler: requireUser,
  schema: {
    querystring: {
      type: 'object',
      properties: {
        page: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, default: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
    },
  },
}, async request => {
  const { page, limit } = request.query;
  // Считаем и выбираем завершённые чекины владельца в одном снимке БД.
  const { rows } = await pool.query(`
    WITH completed AS NOT MATERIALIZED (
      SELECT s.id, s.created_at, ss.updated_at, ss.emotion::text[] AS emotions,
             s.context_text, s.ai_response, s.ai_response_structured, s.selected_choice
      FROM sessions AS s
      JOIN session_states AS ss ON ss.session_id = s.id
      WHERE s.user_id = $1
    )
    SELECT counts.total, entries.*
    FROM (SELECT count(*) AS total FROM completed) AS counts
    LEFT JOIN (
      SELECT * FROM completed
      ORDER BY created_at DESC NULLS LAST, id DESC
      LIMIT $3 OFFSET (($2::bigint - 1) * $3::bigint)
    ) AS entries ON true
    ORDER BY entries.created_at DESC NULLS LAST, entries.id DESC
  `, [request.user.id, page, limit]);
  const total = Number(rows[0].total);
  // LEFT JOIN возвращает итоговое число даже для страницы без записей.
  const sessions = rows.filter(row => row.id !== null).map(({ total, ...session }) => session);
  return { sessions, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
});

fastify.post('/api/sessions', { preHandler: requireUser }, async (request, reply) => {
  const { rows } = await pool.query('INSERT INTO sessions (user_id) VALUES ($1) RETURNING id', [request.user.id]);
  return reply.code(201).send(rows[0]);
});

fastify.delete('/api/sessions/:id', {
  preHandler: requireUser,
  schema: { params: sessionParamsSchema },
}, async (request, reply) => {
  // Условие по владельцу применяется к самому DELETE, а связи удаляются каскадно.
  const { rowCount } = await pool.query(
    'DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING id',
    [request.params.id, request.user.id],
  );
  if (!rowCount) return reply.code(404).send({ message: 'Сессия не найдена' });
  return reply.code(204).send();
});

fastify.post('/api/sessions/bulk-delete', {
  async preValidation(request, reply) {
    // Числа в JSON должны быть числами до стандартного преобразования типов Fastify.
    const ids = request.body?.ids;
    if (Array.isArray(ids) && ids.some(id => typeof id !== 'number')) {
      return reply.code(400).send({ message: 'Идентификаторы чекинов должны быть целыми числами.' });
    }
  },
  preHandler: requireUser,
  schema: {
    body: {
      type: 'object',
      required: ['ids'],
      properties: { ids: { type: 'array', minItems: 1, maxItems: 50, uniqueItems: true, items: sessionIdSchema } },
    },
  },
}, async request => {
  const { rowCount } = await pool.query(
    'DELETE FROM sessions WHERE user_id = $1 AND id = ANY($2::integer[]) RETURNING id',
    [request.user.id, request.body.ids],
  );
  return { deletedCount: rowCount };
});

fastify.patch('/api/sessions/:id/choice', {
  async preValidation(request, reply) {
    if (!isSupportText(request.body?.choice)) {
      return reply.code(400).send({ message: 'Выберите один из вариантов ответа.' });
    }
  },
  preHandler: requireUser,
  schema: {
    params: sessionParamsSchema,
    body: {
      type: 'object',
      required: ['choice'],
      properties: { choice: { type: 'string' } },
    },
  },
}, async (request, reply) => {
  const { id } = request.params;
  const { choice } = request.body;
  // Сверяем вариант с текущим ответом прямо при записи, даже если чекин меняется параллельно.
  const { rows: [owned] } = await pool.query(`
    WITH saved AS (
      UPDATE sessions SET selected_choice = $3
      WHERE id = $1 AND user_id = $2 AND (ai_response_structured->'choices') ? $3::text
      RETURNING selected_choice
    )
    SELECT saved.selected_choice FROM sessions
    LEFT JOIN saved ON true
    WHERE sessions.id = $1 AND sessions.user_id = $2
  `, [id, request.user.id, choice]);
  if (!owned) return reply.code(404).send({ message: 'Сессия не найдена' });
  if (owned.selected_choice === null) {
    return reply.code(400).send({ message: 'Выберите один из вариантов ответа.' });
  }
  return owned;
});

// JSON Schema проверяет выбор до обращения к БД; pg передаёт массив параметром.
fastify.post('/api/sessions/:id/state', {
  async preValidation(request, reply) {
    // Не даём общей настройке Fastify преобразовать число или boolean в текст.
    const context = request.body?.context_text;
    if (context != null && typeof context !== 'string') {
      return reply.code(400).send({ message: 'Контекст должен быть текстом.' });
    }
  },
  preHandler: requireUser,
  schema: {
    params: sessionParamsSchema,
    body: {
      type: 'object',
      required: ['emotions'],
      properties: {
        emotions: emotionsSchema,
        user_text: { type: 'string', maxLength: 1000, default: '' },
        context_text: contextSchema,
      },
    },
  },
}, async (request, reply) => {
  const { id } = request.params;
  const { emotions: selected, user_text, context_text } = request.body;
  const context = context_text?.trim() ? context_text : null;
  // Проверка владельца и запись контекста и маркеров выполняются одним SQL-запросом.
  // Если контекст не передан, сохраняем прежнее значение для совместимости с текущими клиентами.
  // text[] в RETURNING позволяет pg вернуть JSON-массив для пользовательского ENUM.
  const { rows } = await pool.query(`
      WITH checkin AS (
        UPDATE sessions
        SET context_text = CASE WHEN $6::boolean THEN $5::text ELSE context_text END,
            ai_response = NULL, ai_response_structured = NULL, selected_choice = NULL
        WHERE id = $1 AND user_id = $4
        RETURNING id, context_text, xmin::text AS version
      ), saved_state AS (
        INSERT INTO session_states (session_id, emotion, user_text)
        SELECT id, $2::emotion_type[], $3 FROM checkin
        ON CONFLICT (session_id) DO UPDATE
        SET emotion = EXCLUDED.emotion, user_text = EXCLUDED.user_text,
            updated_at = CURRENT_TIMESTAMP
        RETURNING session_id, emotion::text[] AS emotions, user_text
      )
      SELECT saved_state.*, checkin.context_text, checkin.version FROM saved_state
      JOIN checkin ON checkin.id = saved_state.session_id
    `, [id, selected, user_text, request.user.id, context, context_text !== undefined]);
  if (!rows.length) return reply.code(404).send({ message: 'Сессия не найдена' });
  const { version, ...checkin } = rows[0];
  const answer = await generateSupport(checkin.emotions, checkin.context_text, request.log) ?? fallbackSupport;
  let saved;
  try {
    saved = await saveSupport(id, request.user.id, answer, version);
  } catch (err) {
    request.log.warn({ code: err.code }, 'Не удалось сохранить ответ Айки-утки');
  }
  return { ...checkin, ai_response: null, ai_response_structured: saved ?? null };
});

// Не возвращаем клиенту SQL и детали подключения при ошибках базы данных.
fastify.setErrorHandler((err, request, reply) => {
  if (err.statusCode && err.statusCode < 500) {
    return reply.code(err.statusCode).send({ message: err.message });
  }
  request.log.error(err);
  return reply.code(500).send({ message: 'Не удалось сохранить данные. Попробуйте ещё раз.' });
});

const start = async () => {
  try {
    const port = process.env.PORT || 8080;
    await fastify.listen({ port: parseInt(port), host: '0.0.0.0' });
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

if (require.main === module) start();
module.exports = fastify;

// Экспорт пула позволяет тестам подменять query без подключения к PostgreSQL.
module.exports.pool = pool;
