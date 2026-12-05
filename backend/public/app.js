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
const welcomeScreen = document.querySelector('#welcome-screen');
const stateScreen = document.querySelector('#state-screen');
const contextScreen = document.querySelector('#context-screen');
const savedScreen = document.querySelector('#saved-screen');
const historyScreen = document.querySelector('#history-screen');
const screens = [welcomeScreen, stateScreen, contextScreen, savedScreen, historyScreen];
const historyButton = document.querySelector('#history-button');
const historyStatus = document.querySelector('#history-status');
const historyEntries = document.querySelector('#history-entries');
const historyTable = historyEntries.closest('table');
const historyStart = document.querySelector('#history-start');
const historyRetry = document.querySelector('#history-retry');
const checkinDialog = document.querySelector('#checkin-dialog');
const stateLabels = new Map(states);
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' });
const timeFormatter = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'short' });
const options = document.querySelector('#emotion-options');
const error = document.querySelector('#request-error');
const login = document.querySelector('#google-login');
const loginHint = document.querySelector('#login-hint');
const accountName = document.querySelector('#account-name');
const logoutButton = document.querySelector('#logout-button');
let profile = null;
let sessionId;
let saving = false;
let draftScreen = null;
let historyRequest;

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}

function showProfile(user) {
  profile = user;
  login.hidden = loginHint.hidden = Boolean(user);
  historyButton.hidden = logoutButton.hidden = accountName.hidden = !user;
  accountName.textContent = user ? `Вы вошли как ${user.name || user.email}` : '';
  startButton.disabled = !user;
}

function showScreen(screen, focus = screen.querySelector('h1')) {
  if (screen !== historyScreen) {
    historyRequest?.abort();
    historyRequest = undefined;
    if (checkinDialog.open) checkinDialog.close();
    historyEntries.replaceChildren();
  }
  for (const item of screens) item.hidden = item !== screen;
  focus.focus();
}

function resetCheckin() {
  sessionId = undefined;
  draftScreen = null;
  form.reset();
  contextForm.reset();
  supportAnswer.textContent = '';
  updateSelection();
  showScreen(welcomeScreen, startButton);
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
    showError('Время входа истекло. Войдите через Google, чтобы продолжить.');
    login.focus();
    return;
  }
  showError(message);
}

function historyRow(checkin) {
  const timestamp = checkin.updated_at ?? checkin.created_at;
  const moment = timestamp ? new Date(timestamp) : null;
  const date = moment ? dateFormatter.format(moment) : '—';
  const time = moment ? timeFormatter.format(moment) : '—';
  const labels = checkin.emotions.map(emotion => stateLabels.get(emotion) ?? emotion).join(', ');
  const row = document.createElement('tr');
  for (const value of [date, time]) {
    const cell = row.insertCell();
    if (timestamp) {
      const timeElement = document.createElement('time');
      timeElement.dateTime = timestamp;
      timeElement.textContent = value;
      cell.append(timeElement);
    } else {
      cell.textContent = value;
    }
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'history-entry';
  button.textContent = labels;
  button.setAttribute('aria-label', `Открыть чекин, ${date}, ${time}. ${labels}`);
  row.insertCell().append(button);
  row.addEventListener('click', () => {
    document.querySelector('#checkin-date').textContent = moment ? `${date}, ${time}` : 'Дата и время неизвестны';
    document.querySelector('#checkin-emotions').textContent = labels;
    document.querySelector('#checkin-context').textContent = checkin.context_text ?? 'Контекст не добавлен';
    document.querySelector('#checkin-answer').textContent = checkin.ai_response ?? 'Ответ Айки-утки для этого чекина не сохранился';
    button.focus();
    checkinDialog.showModal();
  });
  return row;
}

async function openHistory() {
  if (!profile || logoutButton.disabled) return;
  historyRequest?.abort();
  const controller = new AbortController();
  historyRequest = controller;
  error.hidden = true;
  historyEntries.replaceChildren();
  historyTable.hidden = historyStart.hidden = historyRetry.hidden = true;
  historyStatus.textContent = 'Загружаем ваши чекины…';
  showScreen(historyScreen);
  try {
    const response = await fetch('/api/sessions', { signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error('history unavailable'), { status: response.status });
    const checkins = await response.json();
    if (historyRequest !== controller) return;
    historyEntries.replaceChildren(...checkins.map(historyRow));
    historyTable.hidden = !checkins.length;
    historyStart.hidden = Boolean(checkins.length);
    historyStatus.textContent = checkins.length
      ? ''
      : 'Здесь пока пусто. Ваш первый чекин появится после того, как вы прислушаетесь к себе.';
  } catch (err) {
    if (historyRequest !== controller) return;
    if (err.status === 401) {
      handleCheckinError(err);
      return;
    }
    historyStatus.textContent = 'Не получилось загрузить историю. Можно попробовать ещё раз.';
    historyRetry.hidden = false;
  } finally {
    if (historyRequest === controller) historyRequest = undefined;
  }
}

historyButton.addEventListener('click', openHistory);
historyRetry.addEventListener('click', openHistory);
document.querySelector('#history-home').addEventListener('click', () => {
  showScreen(welcomeScreen, startButton);
});
historyStart.addEventListener('click', () => {
  showScreen(welcomeScreen, startButton);
  startButton.click();
});
checkinDialog.addEventListener('click', event => {
  if (event.target === checkinDialog) checkinDialog.close();
});
checkinDialog.addEventListener('close', () => {
  if (!checkinDialog.open) {
    for (const field of checkinDialog.querySelectorAll('dd')) field.textContent = '';
  }
});

logoutButton.addEventListener('click', async () => {
  historyButton.disabled = logoutButton.disabled = startButton.disabled = nextButton.disabled = supportButton.disabled = true;
  error.hidden = true;
  try {
    await post('/api/auth/logout', {});
    showProfile(null);
    resetCheckin();
    login.focus();
  } catch {
    showError('Не получилось выйти. Можно попробовать ещё раз.');
  } finally {
    historyButton.disabled = logoutButton.disabled = false;
    supportButton.disabled = false;
    startButton.disabled = !profile;
    updateSelection();
  }
});

startButton.addEventListener('click', async () => {
  if (!profile) return;
  error.hidden = true;
  if (draftScreen) {
    showScreen(draftScreen);
    return;
  }
  startButton.disabled = logoutButton.disabled = historyButton.disabled = true;
  try {
    const session = await post('/api/sessions', {});
    sessionId = session.id;
    draftScreen = stateScreen;
    showScreen(draftScreen);
  } catch (err) {
    handleCheckinError(err, 'Не получилось начать чекин. Можно попробовать ещё раз.');
  } finally {
    startButton.disabled = !profile;
    logoutButton.disabled = historyButton.disabled = false;
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!profile || logoutButton.disabled || nextButton.disabled) return;
  error.hidden = true;
  draftScreen = contextScreen;
  showScreen(draftScreen);
});

backButton.addEventListener('click', () => {
  if (logoutButton.disabled) return;
  error.hidden = true;
  draftScreen = stateScreen;
  showScreen(draftScreen);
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
  historyButton.disabled = logoutButton.disabled = supportButton.disabled = backButton.disabled = true;
  contextInput.readOnly = true;
  supportStatus.textContent = 'Айки-утка прислушивается к вашему состоянию…';
  updateSelection();
  error.hidden = true;
  try {
    const checkin = await post(`/api/sessions/${sessionId}/state`, { emotions, context_text: contextInput.value });
    supportAnswer.textContent = checkin.ai_response ?? checkin.support_message;
    draftScreen = null;
    form.reset();
    contextForm.reset();
    showScreen(savedScreen);
  } catch (err) {
    handleCheckinError(err, 'Не получилось сохранить чекин. Ваш текст и выбор здесь. Можно попробовать ещё раз.');
  } finally {
    saving = false;
    supportStatus.textContent = '';
    historyButton.disabled = logoutButton.disabled = supportButton.disabled = backButton.disabled = false;
    contextInput.readOnly = false;
    updateSelection();
  }
});

loadProfile();
