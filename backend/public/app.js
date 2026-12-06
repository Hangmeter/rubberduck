const translationAttributes = {
  'data-i18n': null,
  'data-i18n-placeholder': 'placeholder',
  'data-i18n-aria-label': 'aria-label',
  'data-i18n-alt': 'alt',
};
const fallbacks = new Map();
let translations;

function forEachTranslation(root, visit) {
  for (const [selector, attribute] of Object.entries(translationAttributes)) {
    for (const element of root.querySelectorAll(`[${selector}]`)) {
      visit(element, element.getAttribute(selector), attribute);
    }
  }
}

// Статические подписи и шаблоны динамических строк работают и без JSON.
for (const root of [document, document.querySelector('#locale-fallback').content]) {
  forEachTranslation(root, (element, key, attribute) => {
    fallbacks.set(key, attribute ? element.getAttribute(attribute) : element.textContent);
  });
}

function t(key, vars = {}) {
  const value = key.split('.').reduce((current, part) => {
    return current && typeof current === 'object' && Object.hasOwn(current, part) ? current[part] : undefined;
  }, translations);
  const template = typeof value === 'string' && value.trim() ? value : fallbacks.get(key) ?? '';
  return template.replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(vars, name) ? String(vars[name]) : token);
}

function applyTranslations(root = document) {
  forEachTranslation(root, (element, key, attribute) => {
    if (attribute) element.setAttribute(attribute, t(key));
    else element.textContent = t(key);
  });
}

async function loadLocalization() {
  try {
    const response = await fetch('/locales/ru.json', { signal: AbortSignal.timeout(3500) });
    if (response.ok) {
      translations = await response.json();
      applyTranslations();
    }
  } catch {
    // Сетевой сбой или невалидный JSON оставляет доступными подписи из HTML.
  }
}

const maxStates = 4;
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
  accountName.textContent = user ? t('account.signedIn', { name: user.name || user.email }) : '';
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
    if (failed) showError(t('errors.login'));
  } catch {
    showProfile(null);
    showError(t('errors.profile'));
  }
}

function updateSelection() {
  const count = options.querySelectorAll(':checked').length;
  for (const input of options.querySelectorAll('input')) {
    input.disabled = saving || (count === maxStates && !input.checked);
  }
  nextButton.disabled = saving || count === 0;
  document.querySelector('#selection-count').textContent = t('state.counter', { count, max: maxStates });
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
    showError(t('errors.expired'));
    login.focus();
    return;
  }
  showError(message);
}

function historyRow(checkin) {
  const timestamp = checkin.updated_at ?? checkin.created_at;
  const moment = timestamp ? new Date(timestamp) : null;
  const date = moment ? dateFormatter.format(moment) : t('history.missingValue');
  const time = moment ? timeFormatter.format(moment) : t('history.missingValue');
  const labels = checkin.emotions.map(emotion => t(`states.${emotion}`) || emotion).join(t('history.emotionsSeparator'));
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
  button.setAttribute('aria-label', t('history.openEntry', { date, time, labels }));
  row.insertCell().append(button);
  row.addEventListener('click', () => {
    document.querySelector('#checkin-date').textContent = moment ? t('history.dateTime', { date, time }) : t('history.unknownDate');
    document.querySelector('#checkin-emotions').textContent = labels;
    document.querySelector('#checkin-context').textContent = checkin.context_text ?? t('history.noContext');
    document.querySelector('#checkin-answer').textContent = checkin.ai_response ?? t('history.noAnswer');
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
  historyStatus.textContent = t('history.loading');
  showScreen(historyScreen);
  try {
    const response = await fetch('/api/sessions', { signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error('history unavailable'), { status: response.status });
    const checkins = await response.json();
    if (historyRequest !== controller) return;
    historyEntries.replaceChildren(...checkins.map(historyRow));
    historyTable.hidden = !checkins.length;
    historyStart.hidden = Boolean(checkins.length);
    historyStatus.textContent = checkins.length ? '' : t('history.empty');
  } catch (err) {
    if (historyRequest !== controller) return;
    if (err.status === 401) {
      handleCheckinError(err);
      return;
    }
    historyStatus.textContent = t('errors.history');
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
    showError(t('errors.logout'));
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
    handleCheckinError(err, t('errors.start'));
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
  if (!profile || logoutButton.disabled || saving || emotions.length < 1 || emotions.length > maxStates) return;
  saving = true;
  historyButton.disabled = logoutButton.disabled = supportButton.disabled = backButton.disabled = true;
  contextInput.readOnly = true;
  supportStatus.textContent = t('context.loading');
  updateSelection();
  error.hidden = true;
  try {
    const checkin = await post(`/api/sessions/${sessionId}/state`, { emotions, context_text: contextInput.value });
    supportAnswer.textContent = checkin.ai_response ?? t('saved.fallback');
    draftScreen = null;
    form.reset();
    contextForm.reset();
    showScreen(savedScreen);
  } catch (err) {
    handleCheckinError(err, t('errors.save'));
  } finally {
    saving = false;
    supportStatus.textContent = '';
    historyButton.disabled = logoutButton.disabled = supportButton.disabled = backButton.disabled = false;
    contextInput.readOnly = false;
    updateSelection();
  }
});

loadLocalization().then(() => {
  updateSelection();
  return loadProfile();
});
