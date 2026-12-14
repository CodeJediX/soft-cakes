export const $ = (selector, root = document) => root.querySelector(selector);

export function node(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value);
    else if (key === 'className') element.className = value;
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  element.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return element;
}

export async function api(path, { method = 'GET', data, csrf } = {}) {
  const headers = { Accept: 'application/json' };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-CSRF-Token'] = csrf;
  let response;
  try {
    response = await fetch(path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  } catch {
    throw new Error('We couldn’t connect. Check your connection and try again.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return body;
}

let toastTimer;
export function toast(message) {
  const status = $('#toast');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden = true; }, 4000);
}

export function formError(form, message = '') {
  const result = $('.form-error', form);
  result.textContent = message;
  result.hidden = !message;
}

export function notice(title, text, action) {
  return node('div', { className: 'section-empty' }, node('h2', {}, title), node('p', {}, text), action);
}

const formatter = new Intl.NumberFormat('en-LK', { maximumFractionDigits: 2 });
export const money = cents => 'LKR ' + formatter.format(cents / 100);
export const localDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());
export const stageLabel = stage => stage[0].toUpperCase() + stage.slice(1);
