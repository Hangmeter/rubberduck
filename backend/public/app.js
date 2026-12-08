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
const supportPanels = document.querySelector('#support-panels');
const homeButton = document.querySelector('#home-button');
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
const historySelectAll = document.querySelector('#history-select-all');
const historyDeleteSelected = document.querySelector('#history-delete-selected');
const historyPagination = document.querySelector('#history-pagination');
const historyPrevious = document.querySelector('#history-previous');
const historyNext = document.querySelector('#history-next');
const historyPages = document.querySelector('#history-pages');
const historyTotal = document.querySelector('#history-total');
const historyStart = document.querySelector('#history-start');
const historyHome = document.querySelector('#history-home');
const historyRetry = document.querySelector('#history-retry');
const checkinDialog = document.querySelector('#checkin-dialog');
const checkinAnswer = document.querySelector('#checkin-answer');
const checkinSupportPanels = document.querySelector('#checkin-support-panels');
const checkinClose = document.querySelector('#checkin-close');
const checkinRetry = document.querySelector('#checkin-retry-ai');
const checkinRetryStatus = document.querySelector('#checkin-retry-status');
const checkinRetryError = document.querySelector('#checkin-retry-error');
const checkinDelete = document.querySelector('#checkin-delete');
const deleteDialog = document.querySelector('#history-delete-dialog');
const deleteForm = document.querySelector('#history-delete-form');
const deleteMessage = document.querySelector('#history-delete-message');
const deleteError = document.querySelector('#history-delete-error');
const deleteCancel = document.querySelector('#history-delete-cancel');
const deleteConfirm = document.querySelector('#history-delete-confirm');
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' });
const timeFormatter = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'short' });
const historyPlural = new Intl.PluralRules('ru-RU');
const historyNumber = new Intl.NumberFormat('ru-RU');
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
let historyPage = 1;
let requestedHistoryPage = 1;
let openedCheckin;
let retryingSupport = false;
let pendingDeletion;
let deleting = false;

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

function cancelHistoryRequest() {
  if (historyRequest) {
    historyRequest.abort();
    historyRequest = undefined;
    historyStatus.textContent = '';
  }
}

function showScreen(screen, focus = screen.querySelector('h1')) {
  if (screen !== historyScreen) {
    cancelHistoryRequest();
    if (deleteDialog.open) deleteDialog.close();
    if (checkinDialog.open) checkinDialog.close();
    historyEntries.replaceChildren();
    updateHistorySelection();
    historyPagination.hidden = true;
  }
  for (const item of screens) item.hidden = item !== screen;
  focus.focus();
}

function clearCheckin() {
  sessionId = undefined;
  draftScreen = null;
  form.reset();
  contextForm.reset();
  supportAnswer.textContent = '';
  supportPanels.replaceChildren();
  updateSelection();
}

function resetCheckin() {
  clearCheckin();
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

async function sendJson(url, body, method = 'POST') {
  const response = await fetch(url, {
    method,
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

function updateHistorySelection() {
  const total = historyEntries.querySelectorAll('input').length;
  const count = historyEntries.querySelectorAll('input:checked').length;
  historySelectAll.checked = total > 0 && count === total;
  historySelectAll.indeterminate = count > 0 && count < total;
  historySelectAll.disabled = total === 0;
  historyDeleteSelected.disabled = count === 0;
  historyDeleteSelected.textContent = t('history.deletion.selected', { count: historyNumber.format(count) });
}

function confirmHistoryDeletion(ids, bulk = false) {
  if (!profile || logoutButton.disabled || deleting || deleteDialog.open || !ids.length) return;
  cancelHistoryRequest();
  pendingDeletion = { ids, bulk };
  deleteError.hidden = true;
  deleteMessage.textContent = bulk
    ? t('history.deletion.bulkMessage', { count: historyNumber.format(ids.length) })
    : t('history.deletion.singleMessage');
  deleteDialog.showModal();
}

historyEntries.addEventListener('change', updateHistorySelection);
historySelectAll.addEventListener('change', () => {
  for (const checkbox of historyEntries.querySelectorAll('input')) checkbox.checked = historySelectAll.checked;
  updateHistorySelection();
});
historyDeleteSelected.addEventListener('click', () => {
  const ids = Array.from(historyEntries.querySelectorAll('input:checked'), checkbox => Number(checkbox.value));
  confirmHistoryDeletion(ids, true);
});
checkinDelete.addEventListener('click', () => {
  if (openedCheckin && !retryingSupport) confirmHistoryDeletion([openedCheckin.id]);
});
deleteCancel.addEventListener('click', () => deleteDialog.close());
deleteDialog.addEventListener('cancel', event => {
  if (deleting) event.preventDefault();
});
deleteDialog.addEventListener('click', event => {
  if (event.target === deleteDialog && !deleting) deleteDialog.close();
});
deleteDialog.addEventListener('close', () => {
  if (!deleteDialog.open) pendingDeletion = undefined;
});
deleteForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!pendingDeletion || deleting) return;
  const { ids, bulk } = pendingDeletion;
  deleting = deleteConfirm.disabled = deleteCancel.disabled = true;
  deleteConfirm.textContent = t('history.deletion.pending');
  deleteError.hidden = true;
  try {
    if (bulk) {
      await sendJson('/api/sessions/bulk-delete', { ids });
    } else {
      const response = await fetch(`/api/sessions/${ids[0]}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) {
        throw Object.assign(new Error('deletion failed'), { status: response.status });
      }
    }
    deleteDialog.close();
    if (checkinDialog.open) checkinDialog.close();
    document.querySelector('#history-title').focus({ preventScroll: true });
    openHistory(historyPage);
  } catch (err) {
    if (err.status === 401) handleCheckinError(err);
    else {
      deleteError.textContent = t('errors.historyDelete');
      deleteError.hidden = false;
    }
  } finally {
    deleting = deleteConfirm.disabled = deleteCancel.disabled = false;
    deleteConfirm.textContent = t('history.deletion.confirm');
  }
});

function renderSupport(target, answer) {
  target.hidden = !answer;
  target.replaceChildren();
  if (!answer) return;

  for (const field of ['validation', 'mechanism_insight', 'therapeutic_explanation', 'choices']) {
    const panel = document.createElement('section');
    panel.setAttribute('class', 'support-panel');
    const title = document.createElement('h3');
    title.textContent = t(`support.${field}`);
    panel.append(title);
    target.append(panel);
    if (field === 'choices') return panel;
    const text = document.createElement('p');
    text.textContent = answer[field];
    panel.append(text);
  }
}

function renderChoiceForm(panel, checkin) {
  const form = document.createElement('form');
  form.setAttribute('class', 'support-choice');
  const select = document.createElement('select');
  select.setAttribute('aria-label', t('support.choices'));
  select.setAttribute('required', '');
  const placeholder = document.createElement('option');
  placeholder.setAttribute('value', '');
  placeholder.setAttribute('disabled', '');
  placeholder.setAttribute('selected', '');
  placeholder.textContent = t('support.choose');
  select.append(placeholder);
  for (const choice of checkin.ai_response_structured.choices) {
    const option = document.createElement('option');
    option.setAttribute('value', choice);
    option.textContent = choice;
    select.append(option);
  }
  const submit = document.createElement('button');
  submit.setAttribute('class', 'account-action');
  submit.setAttribute('type', 'submit');
  submit.textContent = t('support.save');
  submit.disabled = true;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('tabindex', '-1');
  form.append(select, submit, status);
  panel.append(form);

  select.addEventListener('change', () => {
    submit.disabled = !select.value;
    status.textContent = '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!profile || logoutButton.disabled || submit.disabled || !select.value) return;
    const choice = select.value;
    select.disabled = submit.disabled = homeButton.disabled = historyButton.disabled = logoutButton.disabled = true;
    status.textContent = t('support.saving');
    try {
      await sendJson(`/api/sessions/${checkin.session_id}/choice`, { choice }, 'PATCH');
      status.textContent = t('support.saved');
      status.focus();
    } catch (err) {
      if (err.status === 401) handleCheckinError(err);
      else {
        status.textContent = t('support.saveError');
        select.disabled = submit.disabled = false;
        submit.focus();
      }
    } finally {
      homeButton.disabled = historyButton.disabled = logoutButton.disabled = false;
    }
  });
}

function renderCheckinAnswer(checkin) {
  const answer = checkin.ai_response_structured;
  const panel = renderSupport(checkinSupportPanels, answer);
  checkinAnswer.hidden = Boolean(answer);
  checkinAnswer.textContent = answer ? '' : checkin.ai_response ?? t('history.noAnswer');
  checkinRetry.hidden = Boolean(answer) || checkin.ai_response != null;
  if (!panel) return;

  const choices = document.createElement('ul');
  for (const choice of answer.choices) {
    const item = document.createElement('li');
    item.textContent = choice;
    choices.append(item);
  }
  const selected = document.createElement('p');
  selected.textContent = checkin.selected_choice
    ? t('support.selected', { choice: checkin.selected_choice })
    : t('support.notSelected');
  panel.append(choices, selected);
}

checkinRetry.addEventListener('click', async () => {
  const checkin = openedCheckin;
  if (!checkin || checkinRetry.hidden || retryingSupport) return;
  retryingSupport = checkinRetry.disabled = checkinClose.disabled = checkinDelete.disabled = true;
  checkinRetryStatus.textContent = t('history.retryAi.loading');
  checkinRetryError.hidden = true;
  try {
    const result = await sendJson(`/api/sessions/${checkin.id}/retry-ai`, {});
    // Строка журнала и диалог используют одну запись, поэтому повторное открытие покажет новый ответ.
    checkin.ai_response_structured = result.ai_response_structured;
    renderCheckinAnswer(checkin);
    checkinRetryStatus.textContent = t('history.retryAi.ready');
  } catch (err) {
    checkinRetryStatus.textContent = '';
    if (err.status === 401) {
      handleCheckinError(err);
      return;
    }
    checkinRetryError.textContent = t(err.status === 409 || err.status === 404 ? 'errors.retryAiConflict' : 'errors.retryAi');
    checkinRetryError.hidden = false;
  } finally {
    retryingSupport = checkinRetry.disabled = checkinClose.disabled = checkinDelete.disabled = false;
    if (checkinDialog.open && checkinRetry.hidden) checkinClose.focus();
  }
});

function historyRow(checkin) {
  const timestamp = checkin.created_at ?? checkin.updated_at;
  const moment = timestamp ? new Date(timestamp) : null;
  const date = moment ? dateFormatter.format(moment) : t('history.missingValue');
  const time = moment ? timeFormatter.format(moment) : t('history.missingValue');
  const labels = checkin.emotions.map(emotion => t(`states.${emotion}`) || emotion).join(t('history.emotionsSeparator'));
  const row = document.createElement('tr');
  const selectionCell = row.insertCell();
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.value = checkin.id;
  checkbox.setAttribute('aria-label', t('history.deletion.selectEntry', { date, time, labels }));
  selectionCell.append(checkbox);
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
  const deleteCell = row.insertCell();
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'account-action history-delete-action history-row-delete';
  remove.textContent = t('history.deletion.confirm');
  remove.setAttribute('aria-label', t('history.deletion.removeEntry', { date, time, labels }));
  remove.addEventListener('click', () => confirmHistoryDeletion([checkin.id]));
  deleteCell.append(remove);
  row.addEventListener('click', event => {
    if (selectionCell.contains(event.target) || deleteCell.contains(event.target)) return;
    cancelHistoryRequest();
    openedCheckin = checkin;
    document.querySelector('#checkin-date').textContent = moment ? t('history.dateTime', { date, time }) : t('history.unknownDate');
    document.querySelector('#checkin-emotions').textContent = labels;
    document.querySelector('#checkin-context').textContent = checkin.context_text ?? t('history.noContext');
    renderCheckinAnswer(checkin);
    checkinRetryStatus.textContent = '';
    checkinRetryError.hidden = true;
    button.focus();
    checkinDialog.showModal();
  });
  return row;
}

function renderHistoryPagination({ total, page, totalPages }) {
  const focusPage = historyPagination.contains(document.activeElement);
  historyPage = page;
  historyPagination.hidden = !total;
  historyPrevious.disabled = page <= 1;
  historyNext.disabled = page >= totalPages;
  historyPages.replaceChildren();
  if (!total) {
    historyTotal.textContent = '';
    return;
  }

  const center = Math.min(Math.max(page, 3), totalPages - 2);
  const pages = totalPages <= 7
    ? Array.from({ length: totalPages }, (_, i) => i + 1)
    : [1, center - 1, center, center + 1, totalPages];

  let previous = 0;
  for (const number of pages) {
    if (number > previous + 1) {
      const gap = document.createElement('li');
      gap.setAttribute('aria-hidden', 'true');
      gap.textContent = t('history.pagination.gap');
      historyPages.append(gap);
    }
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'account-action';
    button.textContent = historyNumber.format(number);
    button.setAttribute('aria-label', t('history.pagination.page', { page: button.textContent }));
    if (number === page) button.setAttribute('aria-current', 'page');
    button.addEventListener('click', () => {
      if (number !== historyPage) openHistory(number);
    });
    item.append(button);
    historyPages.append(item);
    previous = number;
  }
  historyTotal.textContent = t('history.pagination.summary', {
    total: historyNumber.format(total),
    totalPages: historyNumber.format(totalPages),
    records: t(`history.pagination.records.${historyPlural.select(total)}`),
    pages: t(`history.pagination.pages.${historyPlural.select(totalPages) === 'one' ? 'one' : 'other'}`),
  });
  if (focusPage) historyPages.querySelector('[aria-current="page"]').focus();
}

async function openHistory(page = 1) {
  if (!profile || logoutButton.disabled) return;
  if (historyRequest && page === requestedHistoryPage) return;
  historyRequest?.abort();
  const controller = new AbortController();
  historyRequest = controller;
  requestedHistoryPage = page;
  error.hidden = true;
  historyRetry.hidden = true;
  historyStatus.textContent = t('history.loading');
  if (historyScreen.hidden) {
    historyTable.hidden = true;
    showScreen(historyScreen);
  }
  try {
    const params = new URLSearchParams({ page });
    const response = await fetch(`/api/sessions?${params}`, { signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error('history unavailable'), { status: response.status });
    const result = await response.json();
    if (historyRequest !== controller) return;
    if (result.total && result.page > result.totalPages) return openHistory(result.totalPages);
    historyEntries.replaceChildren(...result.sessions.map(historyRow));
    updateHistorySelection();
    historyTable.hidden = !result.sessions.length;
    historyStatus.textContent = result.total ? '' : t('history.empty');
    renderHistoryPagination(result);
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

historyButton.addEventListener('click', () => openHistory());
historyRetry.addEventListener('click', () => openHistory(requestedHistoryPage));
historyPrevious.addEventListener('click', () => openHistory(historyPage - 1));
historyNext.addEventListener('click', () => openHistory(historyPage + 1));
historyHome.addEventListener('click', () => showScreen(welcomeScreen, startButton));
historyStart.addEventListener('click', () => startCheckin(true));
checkinDialog.addEventListener('click', event => {
  if (event.target === checkinDialog && !retryingSupport) checkinDialog.close();
});
checkinDialog.addEventListener('cancel', event => {
  if (retryingSupport) event.preventDefault();
});
checkinDialog.addEventListener('close', () => {
  if (!checkinDialog.open) {
    openedCheckin = undefined;
    for (const id of ['checkin-date', 'checkin-emotions', 'checkin-context']) {
      document.getElementById(id).textContent = '';
    }
    checkinAnswer.textContent = '';
    checkinSupportPanels.replaceChildren();
  }
});

logoutButton.addEventListener('click', async () => {
  historyButton.disabled = logoutButton.disabled = startButton.disabled = nextButton.disabled = supportButton.disabled = true;
  error.hidden = true;
  try {
    await sendJson('/api/auth/logout', {});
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

async function startCheckin(newEntry = false) {
  if (!profile || logoutButton.disabled) return;
  error.hidden = true;
  if (!newEntry && draftScreen) {
    showScreen(draftScreen);
    return;
  }
  startButton.disabled = historyStart.disabled = historyHome.disabled = logoutButton.disabled = historyButton.disabled = true;
  try {
    const session = await sendJson('/api/sessions', {});
    if (newEntry) clearCheckin();
    sessionId = session.id;
    draftScreen = stateScreen;
    showScreen(draftScreen);
  } catch (err) {
    handleCheckinError(err, t('errors.start'));
  } finally {
    startButton.disabled = !profile;
    historyStart.disabled = historyHome.disabled = logoutButton.disabled = historyButton.disabled = false;
  }
}

startButton.addEventListener('click', () => startCheckin());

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

homeButton.addEventListener('click', () => {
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
    const checkin = await sendJson(`/api/sessions/${sessionId}/state`, { emotions, context_text: contextInput.value });
    const panel = renderSupport(supportPanels, checkin.ai_response_structured);
    supportAnswer.hidden = Boolean(panel);
    supportAnswer.textContent = panel ? '' : checkin.ai_response ?? t('saved.fallback');
    if (panel) renderChoiceForm(panel, checkin);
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
  updateHistorySelection();
  return loadProfile();
});
