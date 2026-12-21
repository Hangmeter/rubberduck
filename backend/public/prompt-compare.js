const localizedElements = document.querySelectorAll('[data-i18n]');
const fallbackTemplate = document.querySelector('#compare-fallback');
const labels = new Map(
  [...localizedElements, ...fallbackTemplate.content.querySelectorAll('[data-i18n]')]
    .map(element => [element.dataset.i18n, element.textContent]),
);

function label(key, values = {}) {
  return labels.get(`promptCompare.${key}`).replace(/\{(\w+)\}/g, (_, name) => values[name]);
}

async function loadLabels() {
  try {
    const response = await fetch('/locales/ru.json', { signal: AbortSignal.timeout(3500) });
    if (!response.ok) return;
    const locale = await response.json();
    for (const key of labels.keys()) {
      const [section, name] = key.split('.');
      const text = locale?.[section]?.[name];
      if (typeof text === 'string' && text.trim()) labels.set(key, text);
    }
    for (const element of localizedElements) element.textContent = labels.get(element.dataset.i18n);
  } catch {
    // Резервные подписи доступны из разметки.
  }
}

const runForm = document.querySelector('#run-form');
const runFields = document.querySelector('#run-fields');
const runButton = document.querySelector('#run-button');
const runStatus = document.querySelector('#run-status');
const promptB = document.querySelector('#prompt-b');
const context = document.querySelector('#compare-context');
const emotionCount = document.querySelector('#emotion-count');
const emotions = Array.from(document.querySelectorAll('#comparison-emotions input'));
const loginNeeded = document.querySelector('#login-needed');
const result = document.querySelector('#comparison-result');
const leftAnswer = document.querySelector('#left-answer');
const rightAnswer = document.querySelector('#right-answer');
const rateForm = document.querySelector('#rate-form');
const rateFields = document.querySelector('#rate-fields');
const rateButton = document.querySelector('#rate-button');
const rateStatus = document.querySelector('#rate-status');
const comment = document.querySelector('#compare-comment');

let comparisonId;
let unauthorized = false;
let running = false;
let rating = false;
let revealed = false;

function updateControls() {
  runFields.disabled = rateFields.disabled = unauthorized || running || rating;
  if (revealed) rateFields.disabled = true;
  const count = emotions.filter(input => input.checked).length;
  for (const input of emotions) input.disabled = count === 4 && !input.checked;
  emotionCount.textContent = label('counter', { count });
  runButton.disabled = count === 0 || !promptB.value.trim();
  rateButton.disabled = !rateForm.elements.verdict.value;
}

async function requestJson(url, method = 'GET', body) {
  const response = await fetch(url, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw Object.assign(new Error('request failed'), { status: response.status });
  return response.json();
}

function showError(error, status, messageKey) {
  if (error.status === 401) {
    unauthorized = true;
    loginNeeded.hidden = false;
    status.textContent = '';
  } else {
    status.textContent = label(messageKey);
  }
}

function renderAnswer(target, paragraphs, error) {
  target.replaceChildren(...(error ? [error] : paragraphs).map(text => {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    return paragraph;
  }));
}

runForm.addEventListener('input', updateControls);
rateForm.addEventListener('change', updateControls);

runForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (runFields.disabled || runButton.disabled) return;
  running = true;
  updateControls();
  runStatus.textContent = label('running');
  try {
    const comparison = await requestJson('/api/prompt-compare', 'POST', {
      emotions: emotions.filter(input => input.checked).map(input => input.value),
      context_text: context.value, prompt_b_text: promptB.value,
    });
    comparisonId = comparison.id;
    renderAnswer(leftAnswer, comparison.left_paragraphs, comparison.left_error);
    renderAnswer(rightAnswer, comparison.right_paragraphs, comparison.right_error);
    rateForm.reset();
    rateStatus.textContent = '';
    revealed = false;
    result.hidden = false;
    runStatus.textContent = '';
    document.querySelector('#left-title').focus();
  } catch (error) {
    showError(error, runStatus, 'runError');
  } finally {
    running = false;
    updateControls();
  }
});

rateForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!comparisonId || rateFields.disabled || rateButton.disabled) return;
  const verdict = rateForm.elements.verdict.value;
  rating = true;
  updateControls();
  rateStatus.textContent = label('saving');
  try {
    const saved = await requestJson(`/api/prompt-compare/${comparisonId}/verdict`, 'PATCH', { verdict, comment: comment.value });
    const [left, right] = saved.display_order.map(value => label(value === 'A' ? 'promptAName' : 'promptBName'));
    revealed = true;
    rateStatus.textContent = label('reveal', { left, right });
    rateStatus.focus();
  } catch (error) {
    showError(error, rateStatus, 'rateError');
  } finally {
    rating = false;
    updateControls();
  }
});

async function initialize() {
  await loadLabels();
  runStatus.textContent = label('loading');
  try {
    const data = await requestJson('/api/prompt-compare/default');
    promptB.value = data.prompt_b_text;
    runStatus.textContent = '';
  } catch (error) {
    showError(error, runStatus, 'defaultError');
  }
  updateControls();
}

initialize();
