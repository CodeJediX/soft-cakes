import { $, node, api, toast, notice, formError, money, stageLabel, localDate } from './shared.js';

const paths = ['overview', 'requests', 'catalog', 'audit'];
const transitions = {
  new: ['contacted', 'confirmed', 'cancelled'], contacted: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled'], completed: [], cancelled: []
};
const statusLabels = { new: 'New', contacted: 'Contacted', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const categoryLabels = { cakes: 'Cakes', savoury: 'Savouries', sweets: 'Sweets' };
const dayFormat = new Intl.DateTimeFormat('en-LK', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });
const chartDate = new Intl.DateTimeFormat('en-LK', { day: 'numeric', month: 'short', timeZone: 'UTC' });

let session = null;
let catalog = [];
let catalogPage = 1;
let requestQuery;
let currentRequest = null;
let editedItem = null;

const action = (label, onclick, attributes = {}) => node('button',
  { type: 'button', className: 'button secondary', ...attributes, onclick }, label);
const labelKind = kind => kind === 'custom' ? 'Custom cake' : 'Menu order';
const formatDate = value => dayFormat.format(new Date(value));
const owner = () => session?.role === 'owner';

function signInView(focus = false) {
  session = null;
  $('#workspace').hidden = true;
  $('#operator').hidden = true;
  $('#signout').hidden = true;
  $('#admin-loading').hidden = true;
  $('#admin-login').hidden = false;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  for (const result of document.querySelectorAll('.admin-results')) result.replaceChildren();
  $('#request-detail').replaceChildren();
  $('#editor').reset();
  catalog = [];
  requestQuery = undefined;
  currentRequest = editedItem = null;
  if (focus) $('#login').elements.username.focus();
}

function request(path, method = 'GET', data) {
  return api('/api/admin' + path, { method, data, csrf: session?.csrf }).catch(error => {
    if (error.status === 401 && path !== '/login') signInView(Boolean(session));
    throw error;
  });
}

function setDates(form) {
  const now = localDate();
  form.elements.to.value = now;
  form.elements.from.value = new Date(Date.parse(now) - 29 * 86400000).toISOString().slice(0, 10);
}

function showWorkspace(user) {
  session = user;
  $('#admin-loading').hidden = true;
  $('#admin-login').hidden = true;
  $('#workspace').hidden = false;
  $('#operator').hidden = false;
  $('#operator').textContent = user.username + ' · ' + stageLabel(user.role);
  $('#signout').hidden = false;
  for (const entry of document.querySelectorAll('[data-owner]')) entry.hidden = !owner();
  setDates($('#dashboard-filter'));
  setDates($('#request-filter'));
  showScreen();
}

const generations = new WeakMap();

async function loadInto(selector, load, draw) {
  const area = $(selector);
  const generation = {};
  generations.set(area, generation);
  area.setAttribute('aria-busy', 'true');
  area.replaceChildren(node('p', { role: 'status' }, 'Loading…'));
  try {
    const data = await load();
    if (session && generations.get(area) === generation) draw(area, data);
  } catch (error) {
    if (session && generations.get(area) === generation) {
      area.replaceChildren(notice('Couldn’t load this view', error.message,
        action('Try again', () => loadInto(selector, load, draw))));
    }
  } finally {
    if (generations.get(area) === generation) area.setAttribute('aria-busy', 'false');
  }
}

function countCard(count, label) {
  return node('div', { className: 'panel' }, node('strong', {}, String(count)), node('span', {}, label));
}

function bars(title, description, labels) {
  const max = Math.max(1, ...labels.map(row => row.count));
  return node('section', { className: 'panel chart' }, node('h2', {}, title),
    node('p', { className: 'muted' }, description),
    node('ul', {}, ...labels.map(row => node('li', {}, node('span', {}, row.label),
      node('meter', { min: 0, max, value: row.count, 'aria-hidden': 'true' }), node('strong', {}, String(row.count))))));
}

function timeBuckets(data) {
  const start = Date.parse(data.from);
  const duration = (Date.parse(data.to) - start) / 86400000 + 1;
  const width = duration <= 14 ? 1 : Math.ceil(duration / 14);
  const labels = Array.from({ length: Math.ceil(duration / width) }, (_, index) => {
    const first = start + index * width * 86400000;
    const last = Math.min(Date.parse(data.to), first + (width - 1) * 86400000);
    return { label: chartDate.format(new Date(first)) + (first < last ? ' – ' + chartDate.format(new Date(last)) : ''), count: 0 };
  });
  for (const day of data.days) labels[Math.floor((Date.parse(day.day) - start) / 86400000 / width)].count += day.count;
  return labels;
}

function downloadReport(data) {
  const lines = ['date,type,requests', ...data.days.map(day => [day.day, day.kind, day.count].join(','))];
  const blob = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const anchor = node('a', { href: blob, download: 'soft-cake-requests-' + data.from + '-' + data.to + '.csv' });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blob), 1000);
}

function overview() {
  const form = $('#dashboard-filter');
  const params = new URLSearchParams(new FormData(form));
  loadInto('#dashboard-results', () => request('/dashboard?' + params), (area, data) => {
    const counts = Object.fromEntries(data.groups.map(group => [group.status, group.count]));
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    area.replaceChildren(node('div', { className: 'metric-grid' },
      countCard(total, 'Requests received'), countCard((counts.new ?? 0) + (counts.contacted ?? 0), 'Awaiting confirmation'),
      countCard(data.days.filter(day => day.kind === 'custom').reduce((sum, day) => sum + day.count, 0), 'Custom inquiries'),
      countCard(data.products, 'Published products today')),
    node('p', { className: 'muted' }, 'Previous equally long period: ' + data.previous + (data.previous === 1 ? ' request.' : ' requests.')),
    total ? bars('Requests over time', 'Requests received by date in Sri Lanka time.', timeBuckets(data))
      : notice('No requests in this period', 'When customers submit a request, it will appear here.'),
    total > 0 && bars('Request statuses', 'Current status of requests received in this period.',
      Object.entries(statusLabels).map(([key, label]) => ({ label, count: counts[key] || 0 }))),
    total > 0 && action('Download daily totals CSV', () => downloadReport(data)));
  });
  const indicator = $('#health-status');
  indicator.textContent = 'Checking service…';
  indicator.classList.remove('admin-health-ok');
  api('/api/health').then(() => {
    indicator.textContent = 'Service and database are responding.';
    indicator.classList.add('admin-health-ok');
  }).catch(() => { indicator.textContent = 'Service health could not be verified.'; });
}

function pagination(page, total, size, go) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return node('nav', { className: 'pagination', 'aria-label': 'Pagination' },
    action('Previous', () => go(page - 1), { disabled: page <= 1 }),
    node('span', { role: 'status' }, 'Page ' + page + ' of ' + pages),
    action('Next', () => go(page + 1), { disabled: page >= pages }));
}

function dataList(rows, label) {
  return node('div', { className: 'data-list', role: 'list', 'aria-label': label },
    ...rows.map(cells => node('div', { className: 'data-row', role: 'listitem' }, ...cells)));
}

function loadRequests(page = 1, apply = false) {
  if (!requestQuery || apply) requestQuery = new URLSearchParams(new FormData($('#request-filter')));
  const params = new URLSearchParams(requestQuery);
  params.set('page', String(page));
  loadInto('#request-results', () => request('/requests?' + params), (area, data) => {
    if (!data.requests.length) return area.replaceChildren(notice('No requests found', 'Try different filters or choose a wider date range.'));
    const rows = data.requests.map(item => [
      node('div', {}, node('strong', {}, item.name), node('small', {}, item.reference)),
      node('div', {}, labelKind(item.kind), node('small', {}, 'Needed ' + formatDate(item.needed_date))),
      node('span', { className: 'pill' }, statusLabels[item.status]),
      action('Open', () => showRequest(item), { 'aria-label': 'Open request ' + item.reference })
    ]);
    area.replaceChildren(node('p', { role: 'status', className: 'muted' }, data.total + (data.total === 1 ? ' request' : ' requests')),
      dataList(rows, 'Customer requests'), pagination(page, data.total, 15, loadRequests) || '');
  });
}

function showRequest(item) {
  currentRequest = item;
  const details = item.details;
  const fields = [
    ['Customer', item.name], ['Phone', node('a', { href: 'tel:' + item.phone.replace(/[^\d+]/g, '') }, item.phone)],
    ['Date needed', formatDate(item.needed_date)]
  ];
  if (details.time) fields.push(['Preferred time', details.time]);
  if (details.fulfillment) fields.push(['Fulfilment', details.fulfillment === 'delivery' ? 'Delivery' : 'Pickup']);
  if (details.address) fields.push(['Address', details.address]);
  if (item.kind === 'order') {
    if (details.notes) fields.push(['Instructions', details.notes]);
    fields.push(['Items', details.lines.map(line => line.qty + ' × ' + line.name
      + (line.grams ? ' · ' + line.grams + ' g' : '') + ' · ' + money(line.amount)
      + (line.message ? ' · Message: ' + line.message : '') + (line.decoration ? ' · Decoration: ' + line.decoration : '')).join('\n')],
    ['Delivery estimate', money(details.delivery)], ['Total estimate', money(details.total)]);
  } else {
    for (const [key, label] of Object.entries({ occasion: 'Occasion', theme: 'Theme', colors: 'Colours', budget: 'Budget (LKR)' })) {
      if (details[key]) fields.push([label, details[key]]);
    }
    fields.push(['Flavour', details.flavor], ['Weight', details.weight + ' kg']);
    if (details.wording) fields.push(['Inscription', details.wording]);
    if (details.addons.length) fields.push(['Add-ons', details.addons.join(', ')]);
    if (details.notes) fields.push(['Notes', details.notes]);
  }
  $('#request-detail').replaceChildren(node('h2', { id: 'request-title' }, item.reference),
    node('p', {}, labelKind(item.kind) + ' · ' + statusLabels[item.status]),
    node('dl', {}, ...fields.flatMap(([name, value]) => [node('dt', {}, name), node('dd', {}, value)])));
  const form = $('#request-update');
  const options = transitions[item.status];
  form.elements.status.replaceChildren(node('option', { value: '' }, 'Choose a status'),
    ...options.map(value => node('option', { value }, statusLabels[value])));
  form.hidden = !options.length;
  formError(form);
  const dialog = $('#request-dialog');
  if (!dialog.open) dialog.showModal();
}

function submitForm(form, submit) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('button:not([type="button"])', form);
    if (button.disabled) return;
    button.disabled = true;
    formError(form);
    try { await submit(new FormData(form)); }
    catch (error) { formError(form, error.message); }
    finally { button.disabled = false; }
  });
}

function drawCatalog(focus = false) {
  const params = new FormData($('#catalog-filter'));
  const query = params.get('search').trim().toLowerCase();
  const cat = params.get('cat');
  const visibility = params.get('visibility');
  const sort = params.get('sort');
  const available = catalog.filter(item =>
    (cat === 'all' || cat === item.cat) && (visibility === 'all' || item.active === (visibility === 'active'))
    && (!query || (item.name + ' ' + item.tags).toLowerCase().includes(query)));
  available.sort((first, second) => sort === 'price' ? first.price - second.price
    : sort === 'newest' ? second.id - first.id : first.name.localeCompare(second.name));
  catalogPage = Math.max(1, Math.min(catalogPage, Math.ceil(available.length / 12)));
  const shown = available.slice((catalogPage - 1) * 12, catalogPage * 12);
  const area = $('#catalog-results');
  if (!shown.length) {
    area.replaceChildren(notice('No products found', 'Try different catalog filters.'));
    if (focus) $('#catalog-filter').elements.search.focus();
    return;
  }
  const rows = shown.map(item => [
    node('div', {}, node('strong', {}, item.name), node('small', {}, categoryLabels[item.cat])),
    node('span', {}, money(Math.round(item.price * 100)) + (item.cat === 'cakes' ? ' / kg' : '')),
    node('span', { className: 'pill' }, item.active ? 'Published' : 'Archived'),
    owner() ? node('div', { className: 'button-row' },
      action('Edit', () => editProduct(item), { 'aria-label': 'Edit ' + item.name }),
      item.removable ? action('Remove', event => removeProduct(item, event.currentTarget), {
        'aria-label': 'Remove ' + item.name
      }) : '') : node('span')
  ]);
  area.replaceChildren(node('p', { role: 'status', className: 'muted' }, available.length + ' matching products'),
    dataList(rows, 'Catalog products'), pagination(catalogPage, available.length, 12, value => {
      catalogPage = value; drawCatalog(true);
    }) || '');
  if (focus) {
    const target = $('[role="status"]', area);
    target.tabIndex = -1;
    target.focus();
  }
}

function loadCatalog(focus = false) {
  loadInto('#catalog-results', () => request('/catalog'), (_area, data) => {
    catalog = data;
    drawCatalog(focus);
  });
}

async function removeProduct(item, button) {
  if (!window.confirm(`Permanently remove “${item.name}” from the catalog? Existing requests will keep their item details.`)) return;
  button.disabled = true;
  try {
    await request('/catalog/' + item.id, 'DELETE', { version: item.version });
    loadCatalog(true);
    toast('Product removed.');
  } catch (error) {
    if (error.status === 404 || error.status === 409) loadCatalog(true);
    if (session) toast(error.message);
  } finally {
    button.disabled = false;
  }
}

function editProduct(item = null) {
  editedItem = item;
  const form = $('#editor');
  form.reset();
  formError(form);
  $('#product-title').textContent = item ? 'Edit product' : 'Add product';
  $('#clear-image-field').hidden = !item?.img;
  for (const key of ['name', 'price', 'cat', 'desc', 'tags']) {
    if (item) form.elements.namedItem(key).value = item[key];
  }
  if (item?.img.startsWith('https://')) form.elements.img.value = item.img;
  for (const key of ['active', 'featured', 'sale']) form.elements[key].checked = item?.[key] ?? (key === 'active');
  $('#product-dialog').showModal();
}

async function compress(file) {
  const formatError = 'Choose a JPEG, PNG or WebP image under 6 MB.';
  if (file.size < 16 || file.size > 6_000_000) throw new Error(formatError);
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...bytes);
  const isJpeg = [255, 216, 255].every((value, index) => bytes[index] === value);
  const isPng = [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const isWebP = signature.startsWith('RIFF') && signature.slice(8) === 'WEBP';
  const type = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebP ? 'image/webp' : '';
  if (!type) throw new Error(formatError);
  const source = new Blob([file], { type });
  const bitmap = await createImageBitmap(source).catch(() => { throw new Error('This image could not be read.'); });
  try {
    const canvas = node('canvas');
    const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = canvas.toDataURL('image/webp', 0.79);
    if (webp.length < 530_000) return webp;
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#fffefa';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.7);
    if (jpeg.length < 530_000) return jpeg;
    throw new Error('Choose a smaller image. The optimized photo exceeds 400 KB.');
  } finally {
    bitmap.close();
  }
}

function audit(page = 1) {
  loadInto('#audit-results', () => request('/audit?page=' + page), (area, data) => {
    if (!data.events.length) return area.replaceChildren(notice('No events recorded', 'Operator activity will appear here.'));
    area.replaceChildren(dataList(data.events.map(event => [
      node('strong', {}, event.action.replaceAll('.', ' ')),
      node('span', {}, event.actor),
      node('span', {}, event.subject),
      node('time', { datetime: event.created_at }, new Date(event.created_at)
        .toLocaleString('en-LK', { timeZone: 'Asia/Colombo', dateStyle: 'short', timeStyle: 'short' }))
    ]), 'Audit events'), pagination(page, data.total, 25, audit) || '');
  });
}

function showScreen() {
  if (!session) return;
  const requested = location.hash.slice(1);
  const active = paths.includes(requested) && (requested !== 'audit' || owner()) ? requested : 'overview';
  for (const entry of document.querySelectorAll('[data-screen]')) {
    if (entry.dataset.screen === active) entry.setAttribute('aria-current', 'page');
    else entry.removeAttribute('aria-current');
  }
  for (const view of document.querySelectorAll('[data-view]')) view.hidden = view.dataset.view !== active;
  ({ overview, requests: loadRequests, catalog: loadCatalog, audit })[active]();
}

submitForm($('#login'), async data => {
  const user = await request('/login', 'POST', Object.fromEntries(data));
  $('#login').reset();
  showWorkspace(user);
  $('[data-screen][aria-current]').focus();
});
$('#signout').addEventListener('click', async () => {
  try { await request('/logout', 'POST'); signInView(true); }
  catch (error) { toast(error.message); }
});
$('#dashboard-filter').addEventListener('submit', event => { event.preventDefault(); overview(); });
$('#refresh-dashboard').addEventListener('click', overview);
$('#request-filter').addEventListener('submit', event => { event.preventDefault(); loadRequests(1, true); });
$('#catalog-filter').addEventListener('input', () => { catalogPage = 1; drawCatalog(); });
$('#catalog-filter').addEventListener('submit', event => { event.preventDefault(); drawCatalog(); });
$('#new-product').addEventListener('click', () => editProduct());
$('#import-catalog').addEventListener('click', () => { $('#import-form').reset(); formError($('#import-form')); $('#import-dialog').showModal(); });
for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => $('#' + button.dataset.close).close());

submitForm($('#request-update'), async data => {
  const item = currentRequest;
  const status = data.get('status');
  if (status === 'cancelled' && !window.confirm('Cancel request ' + item.reference + '?')) return;
  const result = await request('/requests/' + item.reference, 'PATCH', { status, current: item.status });
  if (currentRequest === item && $('#request-dialog').open) showRequest(result);
  loadRequests();
  toast('Request status updated.');
});
submitForm($('#editor'), async data => {
  const item = editedItem;
  const payload = Object.fromEntries(data);
  const file = payload.image;
  delete payload.image;
  delete payload.clearImage;
  payload.price = Number(payload.price);
  for (const flag of ['active', 'featured', 'sale']) payload[flag] = data.has(flag);
  if (file.size) payload.img = await compress(file);
  else if (data.has('clearImage')) payload.img = '';
  else if (!payload.img) delete payload.img;
  if (item) payload.version = item.version;
  await request('/catalog' + (item ? '/' + item.id : ''), item ? 'PUT' : 'POST', payload);
  if (editedItem === item) $('#product-dialog').close();
  loadCatalog();
  toast('Product saved.');
});
submitForm($('#import-form'), async data => {
  const file = data.get('file');
  if (file.size > 11_900_000) throw new Error('Catalog file is too large. Import a file under 11.9 MB.');
  let products;
  try { products = JSON.parse(await file.text()); }
  catch { throw new Error('The file doesn’t contain valid JSON.'); }
  const result = await request('/import', 'POST', { products });
  $('#import-dialog').close();
  loadCatalog();
  toast('Imported ' + result.count + (result.count === 1 ? ' product.' : ' products.'));
});

addEventListener('hashchange', showScreen);
request('/session').then(showWorkspace).catch(error => {
  if (error.status !== 401) {
    signInView();
    formError($('#login'), error.message);
  }
});

