const states = [
  ['ANXIETY', 'Тревога'], ['GUILT', 'Вина'], ['SHAME', 'Стыд'],
  ['FATIGUE', 'Усталость / переутомление'], ['CHAOS', 'Мысли скачут'],
  ['AVERSION', 'Не хочется заниматься этой задачей / скука'],
  ['APATHY', 'Апатия, подавленность'], ['IRRITATION', 'Раздражение, протест'],
  ['FROZEN', 'Оцепенение / ступор'], ['PERFECTIONISM', 'Страх сделать неидеально'],
];
const startButton = document.querySelector('#start-button');
const nextButton = document.querySelector('#next-button');
const form = document.querySelector('#state-form');
const contextForm = document.querySelector('#context-form');
const contextInput = document.querySelector('#context-text');
const supportButton = document.querySelector('#support-button');
const supportStatus = document.querySelector('#support-status');
const supportAnswer = document.querySelector('#support-answer');
const backButton = document.querySelector('#back-button');
const stateScreen = document.querySelector('#state-screen');
const contextScreen = document.querySelector('#context-screen');
const options = document.querySelector('#emotion-options');
const error = document.querySelector('#request-error');
const login = document.querySelector('#google-login');
const loginHint = document.querySelector('#login-hint');
const accountName = document.querySelector('#account-name');
const logoutButton = document.querySelector('#logout-button');
let profile = null;
let sessionId;
let saving = false;

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}

function showProfile(user) {
  profile = user;
  login.hidden = loginHint.hidden = Boolean(user);
  logoutButton.hidden = accountName.hidden = !user;
  accountName.textContent = user ? `Вы вошли как ${user.name || user.email}` : '';
  startButton.disabled = !user;
}

function resetCheckin() {
  sessionId = undefined;
  form.reset();
  contextForm.reset();
  supportAnswer.textContent = '';
  updateSelection();
  document.querySelector('#welcome-screen').hidden = false;
  stateScreen.hidden = true;
  contextScreen.hidden = true;
  document.querySelector('#saved-screen').hidden = true;
}

async function loadProfile() {
  const url = new URL(window.location.href);
  const failed = url.searchParams.get('auth') === 'failed';
  if (failed) {
    url.searchParams.delete('auth');
    history.replaceState(null, '', url);
  }
  try {
    const response = await fetch('/api/auth/me');
    if (!response.ok && response.status !== 401) throw new Error('profile unavailable');
    showProfile(response.ok ? await response.json() : null);
    if (failed) showError('Вход через Google не завершился. Можно попробовать ещё раз.');
  } catch {
    showProfile(null);
    showError('Не получилось проверить вход. Можно обновить страницу или войти снова.');
  }
}

for (const [value, text] of states) {
  const label = document.createElement('label');
  label.className = 'emotion-option';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.name = 'emotion';
  input.value = value;
  label.append(input, document.createTextNode(text));
  options.append(label);
}

function updateSelection() {
  const count = options.querySelectorAll(':checked').length;
  for (const input of options.querySelectorAll('input')) {
    input.disabled = saving || (count === 4 && !input.checked);
  }
  nextButton.disabled = saving || count === 0;
  document.querySelector('#selection-count').textContent = `Выбрано: ${count} из 4`;
}
options.addEventListener('change', updateSelection);

async function post(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Object.assign(new Error('request failed'), { status: response.status });
  if (response.status !== 204) return response.json();
}

function handleCheckinError(err, message) {
  if (err.status === 401) {
    showProfile(null);
    resetCheckin();
    showError('Время входа истекло. Войдите через Google, чтобы начать чекин.');
    login.focus();
    return;
  }
  showError(message);
}

logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = startButton.disabled = nextButton.disabled = supportButton.disabled = true;
  error.hidden = true;
  try {
    await post('/api/auth/logout', {});
    showProfile(null);
    resetCheckin();
    login.focus();
  } catch {
    showError('Не получилось выйти. Можно попробовать ещё раз.');
  } finally {
    logoutButton.disabled = false;
    supportButton.disabled = false;
    startButton.disabled = !profile;
    updateSelection();
  }
});

startButton.addEventListener('click', async () => {
  if (!profile) return;
  startButton.disabled = logoutButton.disabled = true;
  error.hidden = true;
  try {
    const session = await post('/api/sessions', {});
    sessionId = session.id;
    document.querySelector('#welcome-screen').hidden = true;
    stateScreen.hidden = false;
    document.querySelector('#state-title').focus();
  } catch (err) {
    handleCheckinError(err, 'Не получилось начать чекин. Можно попробовать ещё раз.');
  } finally {
    startButton.disabled = !profile;
    logoutButton.disabled = false;
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!profile || logoutButton.disabled || nextButton.disabled) return;
  error.hidden = true;
  stateScreen.hidden = true;
  contextScreen.hidden = false;
  document.querySelector('#context-title').focus();
});

backButton.addEventListener('click', () => {
  if (logoutButton.disabled) return;
  error.hidden = true;
  contextScreen.hidden = true;
  stateScreen.hidden = false;
  document.querySelector('#state-title').focus();
});

document.querySelector('#home-button').addEventListener('click', () => {
  resetCheckin();
  startButton.focus();
});

contextForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const emotions = [...options.querySelectorAll(':checked')].map(input => input.value);
  if (!profile || logoutButton.disabled || saving || emotions.length < 1 || emotions.length > 4) return;
  saving = true;
  logoutButton.disabled = supportButton.disabled = backButton.disabled = true;
  contextInput.readOnly = true;
  supportStatus.textContent = 'Айки-утка прислушивается к вашему состоянию…';
  updateSelection();
  error.hidden = true;
  try {
    const checkin = await post(`/api/sessions/${sessionId}/state`, { emotions, context_text: contextInput.value });
    supportAnswer.textContent = checkin.ai_response ?? checkin.support_message;
    contextForm.reset();
    contextScreen.hidden = true;
    document.querySelector('#saved-screen').hidden = false;
    document.querySelector('#saved-title').focus();
  } catch (err) {
    handleCheckinError(err, 'Не получилось сохранить чекин. Ваш текст и выбор здесь. Можно попробовать ещё раз.');
  } finally {
    saving = false;
    supportStatus.textContent = '';
    logoutButton.disabled = supportButton.disabled = backButton.disabled = false;
    contextInput.readOnly = false;
    updateSelection();
  }
});

loadProfile();
