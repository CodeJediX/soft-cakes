import { lineKey, unitCents } from './pricing.js';
import { $, node, api, toast, notice, formError, money, localDate } from './shared.js';
import { icon, supplyProducts, showProductPreview, setupCustomPreview, setupLuxe, copyReference } from './luxe.js';

const categories = { all: 'All products', cakes: 'Cakes', savoury: 'Savouries', sweets: 'Sweets' };
const page = document.body.dataset.page;
const keys = { bag: 'softCakeCart', wish: 'softCakeWish', profile: 'softCakeUser', recent: 'softCakeRecent' };

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(keys[key])) ?? fallback; }
  catch { return fallback; }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(keys[key]);
    else localStorage.setItem(keys[key], JSON.stringify(value));
    return true;
  } catch {
    toast('This browser couldn’t save your changes.');
    return false;
  }
}

function productId(item) {
  const id = Number(typeof item === 'object' ? item?.id : item);
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

function legacyGrams(item) {
  if (Number.isInteger(item.grams) && item.grams >= 0 && item.grams <= 50_000) return item.grams;
  if (typeof item.size === 'string') {
    const match = /^(\d+(?:\.\d+)?)\s*(kg|g)$/i.exec(item.size);
    if (match) return Math.min(50_000, Math.round(Number(match[1]) * (match[2].toLowerCase() === 'kg' ? 1000 : 1)));
  }
  return item.cat === 'cakes' ? 1000 : 0;
}

function personalisation(item) {
  const options = {};
  for (const key of ['message', 'decoration']) {
    if (typeof item[key] === 'string' && item[key].trim()) options[key] = item[key].trim();
  }
  return options;
}

function cakeOptions(item = {}) {
  const controls = node('details', { className: 'cake-options', open: Boolean(item.grams) },
    node('summary', {}, 'Personalise your cake'),
    node('label', {}, 'Cake message', node('input', { name: 'message', maxlength: 120, value: item.message || '' })),
    node('label', {}, 'Decoration or extras', node('input', { name: 'decoration', maxlength: 200,
      placeholder: 'Frosting, candles or a topper', value: item.decoration || '' })),
    node('small', { className: 'muted' }, 'The bakery will confirm availability and any extra charges separately.'));
  return controls;
}

function bag() {
  const list = read('bag', []);
  if (!Array.isArray(list)) return [];
  const lines = new Map();
  for (const item of list) {
    const id = productId(item);
    const quantity = Number(item?.qty);
    if (!id || !Number.isSafeInteger(quantity) || quantity < 1) continue;
    const line = { id, grams: legacyGrams(item), qty: quantity, ...personalisation(item) };
    const key = lineKey(line);
    line.qty = Math.min(99, quantity + (lines.get(key)?.qty ?? 0));
    lines.set(key, line);
  }
  return [...lines.values()];
}

function wishes() {
  const list = read('wish', []);
  return Array.isArray(list) ? [...new Set(list.map(productId).filter(Boolean))] : [];
}

function toggleWish(id) {
  const saved = wishes();
  const active = saved.includes(id);
  if (!write('wish', active ? saved.filter(value => value !== id) : [...saved, id])) return;
  refreshWishButtons();
  toast(active ? 'Removed from your wishlist.' : 'Saved to your wishlist.');
}

function refreshWishButtons() {
  const saved = new Set(wishes());
  for (const control of document.querySelectorAll('[data-wish-id]')) {
    const active = saved.has(Number(control.dataset.wishId));
    control.setAttribute('aria-pressed', String(active));
    if (control.classList.contains('card-heart')) {
      control.setAttribute('aria-label', (active ? 'Remove ' : 'Save ') + control.dataset.wishName
        + (active ? ' from wishlist' : ' to wishlist'));
    } else {
      control.textContent = active ? 'Saved to wishlist' : 'Save to wishlist';
    }
  }
}

function recentIds() {
  const list = read('recent', []);
  return Array.isArray(list) ? [...new Set(list.map(productId).filter(Boolean))].slice(0, 4) : [];
}

function remember(item) {
  const previous = recentIds();
  if (previous[0] === item.id) return;
  write('recent', [item.id, ...previous.filter(id => id !== item.id)].slice(0, 4));
}

function updateBadge() {
  const badge = $('#bag-count');
  const count = bag().reduce((sum, item) => sum + item.qty, 0);
  badge.textContent = count > 99 ? '99+' : String(count);
}

function addBag(id, qty, grams, options = {}) {
  const lines = bag();
  const next = { id, qty, grams, ...options };
  const existing = lines.find(line => lineKey(line) === lineKey(next));
  if ((existing?.qty ?? 0) + qty > 99 || (!existing && lines.length >= 20)) {
    toast('Your bag can hold 20 different lines and up to 99 units per line.');
    return false;
  }
  if (existing) existing.qty += qty;
  else lines.push(next);
  if (!write('bag', lines)) return false;
  updateBadge();
  const badge = $('#bag-count');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    badge.animate([{ scale: 1 }, { scale: 1.24 }, { scale: 1 }], { duration: 450 });
  }
  document.dispatchEvent(new Event('softcake:added'));
  toast('Added to your shopping bag.');
  return true;
}

function link(label, href, className = 'button secondary') {
  return node('a', { href, className }, label);
}

function button(label, onclick, className = 'quiet') {
  return node('button', { type: 'button', className, onclick }, label);
}

const editorialImages = {
  '/assets/102.webp': '/assets/luxe-fish.webp',
  '/assets/103.webp': '/assets/luxe-chicken.webp',
  '/assets/402.webp': '/assets/luxe-pizza.webp',
  '/assets/404.webp': '/assets/luxe-cupcake.webp',
  '/assets/502.webp': '/assets/luxe-chocolate-card.webp'
};
const usesIllustrativeImage = item => /^\/assets\/\d+\.webp$/.test(item.img);

function picture(item, details = false) {
  const classes = 'product-picture' + (details ? ' detail-photo' : '');
  const replacement = node('span', { className: classes + ' no-image', 'data-category': item.cat, 'aria-hidden': 'true' });
  if (!item.img) return replacement;
  const src = Object.hasOwn(editorialImages, item.img) ? editorialImages[item.img] : item.img;
  return node('img', { className: classes, src, alt: details ? item.name : '', loading: details ? 'eager' : 'lazy',
    decoding: 'async', width: 660, height: 440, onerror: event => {
      const image = event.currentTarget;
      if (image.getAttribute('src') !== item.img) image.src = item.img;
      else image.replaceWith(replacement);
    } });
}

const detailURL = id => '/product-details.html?id=' + id;
const unitPrice = (item, grams) => unitCents(Math.round(item.price * 100), grams);
const weightLabel = grams => grams >= 1000 ? (grams / 1000) + ' kg' : grams + ' g';
const priceLabel = item => money(Math.round(item.price * 100)) + (item.cat === 'cakes' ? ' / kg' : '');

function card(item, actions) {
  const active = wishes().includes(item.id);
  const heart = node('button', {
    type: 'button', className: 'icon-button card-heart',
    'data-wish-id': item.id, 'data-wish-name': item.name, 'aria-pressed': String(active),
    'aria-label': (active ? 'Remove ' : 'Save ') + item.name + (active ? ' from wishlist' : ' to wishlist'),
    onclick: () => toggleWish(item.id)
  }, icon('heart'));
  const preview = node('button', {
    type: 'button', className: 'quiet', 'aria-label': 'Quick view of ' + item.name, 'aria-haspopup': 'dialog',
    onclick: event => {
      const opener = event.currentTarget;
      showProductPreview(item, node('div', { className: 'quick-product' }, picture(item, true),
        node('div', { className: 'detail-copy' },
          node('p', { className: 'eyebrow' }, categories[item.cat]),
          node('p', { className: 'price' }, priceLabel(item)),
          item.desc && node('p', {}, item.desc),
          usesIllustrativeImage(item) && node('small', { className: 'muted' }, 'Illustrative photo'), purchaseForm(item),
          link('Full product details', detailURL(item.id), 'text-link'))), opener);
      refreshWishButtons();
    }
  }, 'Quick view');
  return node('article', { className: 'product-card' },
    node('a', { href: detailURL(item.id) }, node('span', { className: 'product-image-wrap' }, picture(item)),
      node('div', { className: 'card-info' },
        node('p', { className: 'eyebrow' }, categories[item.cat], item.sale ? ' · On special' : ''),
        node('h3', {}, item.name), node('p', {}, priceLabel(item)),
        item.desc && node('span', { className: 'card-description' }, item.desc),
        node('span', { className: 'card-detail' }, item.cat === 'cakes' ? 'Customise cake →' : 'View details →'))),
    actions ? node('div', { className: 'card-actions' }, ...actions)
      : node('div', { className: 'card-controls' }, heart, preview));
}

function occasionFinder(products) {
  const finder = $('#occasion-finder');
  const result = $('#finder-result');
  const options = [...finder.querySelectorAll('[data-occasion]')];
  const titles = { cakes: 'Celebration cakes', savoury: 'Savouries to share', sweets: 'Sweet treats' };
  function setCategory(category) {
    options.forEach(option => option.setAttribute('aria-pressed', String(option.dataset.occasion === category)));
    const matches = products.filter(item => item.cat === category).sort((first, second) => Number(second.featured) - Number(first.featured)).slice(0, 3);
    result.replaceChildren(node('h3', {}, titles[category]),
      matches.length ? node('ul', {}, ...matches.map(item => node('li', {},
        node('a', { href: detailURL(item.id) }, item.name, icon('arrow')), node('small', {}, priceLabel(item)))))
        : node('p', { className: 'muted' }, 'There are no published items in this category right now.'),
      node('a', { className: 'text-link', href: '/shop.html?cat=' + category }, 'See this part of the menu', icon('arrow')));
  }
  options.forEach(option => option.addEventListener('click', () => setCategory(option.dataset.occasion)));
  finder.hidden = false;
  setCategory('cakes');
}

function recentProducts(products) {
  const section = $('#recent-products');
  const grid = $('#recent-grid');
  const map = new Map(products.map(item => [item.id, item]));
  function render() {
    const found = recentIds().map(id => map.get(id)).filter(Boolean);
    section.hidden = !found.length;
    grid.replaceChildren(...found.map(item => card(item)));
  }
  $('#clear-recent').addEventListener('click', () => {
    if (write('recent', null)) {
      render();
      $('#shop-filters input[type="search"]').focus({ preventScroll: true });
      toast('Recently viewed products cleared.');
    }
  });
  window.addEventListener('pageshow', render);
  window.addEventListener('storage', event => { if (event.key === keys.recent || event.key === null) render(); });
  render();
}

function setMobileNav() {
  const toggle = $('.mobile-menu');
  const nav = $('#main-nav');
  function close() {
    nav.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');
  }
  toggle.addEventListener('click', () => {
    if (nav.classList.contains('is-open')) close();
    else {
      nav.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Close menu');
      $('a', nav).focus();
    }
  });
  nav.addEventListener('click', close);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('is-open')) {
      close();
      toggle.focus();
    }
  });
  document.addEventListener('focusin', event => {
    if (event.target !== toggle && !nav.contains(event.target)) close();
  });
  document.addEventListener('pointerdown', event => {
    if (!toggle.contains(event.target) && !nav.contains(event.target)) close();
  });
  matchMedia('(max-width: 720px)').addEventListener('change', close);
}

function catalogLoader(selector, render) {
  const region = $(selector);
  async function load() {
    try {
      const catalog = await api('/api/catalog');
      supplyProducts(catalog.products);
      render(catalog);
    } catch (error) {
      const retry = button('Try again', load, 'button secondary');
      region.replaceChildren(node('div', { className: 'load-error', role: 'alert' }, node('p', {}, error.message), retry));
    }
  }
  return load();
}

function home({ products, whatsapp }) {
  if (/^[1-9]\d{7,14}$/.test(whatsapp)) $('#contact-whatsapp').href = 'https://wa.me/' + whatsapp;
  const featured = products.filter(item => item.featured);
  $('#featured').replaceChildren(...(featured.length ? featured.slice(0, 4).map(item => card(item))
    : [notice('Explore the bakery menu', 'Browse everything available today.', link('View menu', '/shop.html'))]));
  occasionFinder(products);
}

function shop({ products }) {
  recentProducts(products);
  const form = $('#shop-filters');
  const grid = $('#shop-grid');
  const categoryNav = $('#categories');
  const fields = form.elements;
  let category = 'all';

  function useURL() {
    const params = new URL(location.href).searchParams;
    const selected = params.get('cat');
    category = Object.hasOwn(categories, selected) ? selected : 'all';
    fields.q.value = (params.get('q') || '').slice(0, 100);
    fields.max.value = params.get('max') || '';
    fields.sort.value = ['asc', 'desc', 'name'].includes(params.get('sort')) ? params.get('sort') : '';
    renderTags(params.get('tag') || '');
  }

  function renderTags(tag = '') {
    const tags = new Set(products.filter(item => category === 'all' || item.cat === category)
      .flatMap(item => item.tags.split(',').map(value => value.trim().toLowerCase()).filter(Boolean)));
    fields.tag.replaceChildren(node('option', { value: '' }, 'Any flavour'),
      ...[...tags].sort().map(value => node('option', { value }, value)));
    fields.tag.value = tags.has(tag) ? tag : '';
  }

  function render(updateURL = true) {
    const query = fields.q.value.trim().toLowerCase();
    const max = fields.max.value && fields.max.validity.valid ? Number(fields.max.value) : Infinity;
    const tag = fields.tag.value;
    const sorted = products.filter(item => (category === 'all' || category === item.cat)
      && (!query || [item.name, item.desc, item.tags].join(' ').toLowerCase().includes(query))
      && item.price <= max
      && (!tag || item.tags.toLowerCase().split(',').map(value => value.trim()).includes(tag)));
    const sort = fields.sort.value;
    if (sort === 'asc') sorted.sort((first, second) => first.price - second.price);
    if (sort === 'desc') sorted.sort((first, second) => second.price - first.price);
    if (sort === 'name') sorted.sort((first, second) => first.name.localeCompare(second.name));
    $('#product-count').textContent = sorted.length + (sorted.length === 1 ? ' product' : ' products');
    grid.replaceChildren(...(sorted.length ? sorted.map(item => card(item))
      : [notice('No matches', 'Try a different term or clear your filters.', button('Clear filters', clear))]));
    if (updateURL) {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('cat', category);
      if (query) params.set('q', fields.q.value.trim());
      if (max !== Infinity) params.set('max', fields.max.value);
      if (tag) params.set('tag', tag);
      if (sort) params.set('sort', sort);
      history.replaceState(null, '', '/shop.html' + (params.size ? '?' + params : ''));
    }
    for (const element of categoryNav.children) {
      if (element.dataset.category === category) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
    }
  }

  function clear() {
    form.reset();
    category = 'all';
    renderTags();
    render();
    fields.q.focus();
  }

  categoryNav.replaceChildren(...Object.entries(categories).map(([key, label]) =>
    node('a', { 'data-category': key, href: '/shop.html' + (key === 'all' ? '' : '?cat=' + key), onclick: event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      category = key;
      renderTags(fields.tag.value);
      render();
    } }, label)));
  useURL();
  render(false);
  form.addEventListener('submit', event => { event.preventDefault(); render(); });
  form.addEventListener('input', () => render());
  $('#clear-filters').addEventListener('click', clear);
  window.addEventListener('popstate', () => { useURL(); render(false); });
}

let quantityId = 0;

function quantityStepper(value, productName) {
  const suffix = productName ? ' for ' + productName : '';
  const min = 1;
  const max = 99;
  const input = node('input', {
    id: 'quantity-' + ++quantityId, type: 'number', min, max, step: 1, value,
    inputmode: 'numeric', required: true, 'aria-label': 'Quantity' + suffix
  });
  const decrease = node('button', { type: 'button', 'aria-label': 'Decrease quantity' + suffix, onclick: () => step(-1) }, '−');
  const increase = node('button', { type: 'button', 'aria-label': 'Increase quantity' + suffix, onclick: () => step(1) }, '+');
  let lastValid = value;

  const current = () => Number.isInteger(input.valueAsNumber) ? input.valueAsNumber : lastValid;
  function sync() {
    if (input.validity.valid) lastValid = input.valueAsNumber;
    decrease.disabled = current() <= min;
    increase.disabled = current() >= max;
  }
  function setValue(quantity) {
    input.value = String(quantity);
    sync();
  }
  function step(delta) {
    setValue(Math.min(max, Math.max(min, current() + delta)));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  input.addEventListener('input', sync);
  sync();
  return { input, control: node('div', { className: 'quantity-stepper' }, decrease, input, increase), setValue };
}

function purchaseForm(item, allowServing = false) {
  const { input: qty, control } = quantityStepper(1);
  const weight = item.cat === 'cakes'
    ? node('input', { type: 'number', min: 0.05, max: 50, step: 0.001, value: 1, required: true, inputmode: 'decimal' }) : null;
  const grams = () => weight ? Math.round(weight.valueAsNumber * 1000) : 0;
  const price = node('p', { className: 'price', role: 'status' });
  const wish = button('', () => toggleWish(item.id), 'button secondary');
  wish.setAttribute('data-wish-id', String(item.id));
  wish.setAttribute('aria-pressed', String(wishes().includes(item.id)));
  wish.textContent = wishes().includes(item.id) ? 'Saved to wishlist' : 'Save to wishlist';
  const servings = allowServing && weight ? node('input', {
    type: 'text', inputmode: 'numeric', maxlength: 4, placeholder: 'e.g. 12'
  }) : null;
  const estimate = servings && node('p', { 'aria-live': 'polite' }, 'Divide the total cake weight by your chosen portions.');
  const estimator = servings && node('details', { className: 'serving-estimator' },
    node('summary', {}, 'Estimate serving size'), node('label', {}, 'Number of servings', servings), estimate);
  const confirmation = !allowServing && node('p', { role: 'status', className: 'quick-confirmation', hidden: true });
  const form = node('form', { className: 'detail-form', onsubmit: event => {
    event.preventDefault();
    const added = addBag(item.id, qty.valueAsNumber, grams(), personalisation(Object.fromEntries(new FormData(form))));
    if (confirmation) {
      confirmation.hidden = false;
      confirmation.textContent = added ? 'Added to your shopping bag.' : 'Unable to add this quantity to your bag.';
    }
  } },
  node('div', { className: 'form-columns' },
    node('div', { className: 'quantity-field' }, node('label', { for: qty.id }, 'Quantity'), control),
    weight && node('label', {}, 'Weight per cake (kg)', weight)),
  weight && cakeOptions(), price,
  node('div', { className: 'button-row' }, node('button', { className: 'button primary' }, 'Add to bag'), wish),
  estimator, confirmation);

  function updateTotal() {
    const valid = qty.validity.valid && (!weight || weight.validity.valid);
    price.textContent = valid ? 'Total ' + money(unitPrice(item, grams()) * qty.valueAsNumber)
      : 'Choose a valid quantity and size.';
    if (servings) {
      const portions = Number(servings.value.trim());
      estimate.textContent = valid && /^[1-9][0-9]{0,3}$/.test(servings.value.trim()) && portions <= 1000
        ? 'About ' + (grams() * qty.valueAsNumber / portions).toLocaleString('en-LK', { maximumFractionDigits: 1 }) + ' g per serving.'
        : 'Enter a whole number from 1 to 1,000 to estimate the weight per portion.';
    }
  }

  form.addEventListener('input', updateTotal);
  updateTotal();
  return form;
}

function details({ products }) {
  const id = Number(new URL(location.href).searchParams.get('id'));
  const item = products.find(value => value.id === id);
  const area = $('#product-detail');
  if (!item) return area.replaceChildren(notice('Product unavailable', 'This item may have moved or left the menu.',
    link('Browse the menu', '/shop.html')));
  document.title = item.name + ' | Soft Cake';
  remember(item);
  const form = purchaseForm(item, true);
  area.replaceChildren(node('article', { className: 'product-detail' }, picture(item, true),
    node('div', { className: 'detail-copy' }, node('p', { className: 'eyebrow' }, categories[item.cat]),
      node('h1', {}, item.name), node('p', { className: 'price' }, priceLabel(item)), item.desc && node('p', {}, item.desc),
      usesIllustrativeImage(item) && node('small', { className: 'muted' }, 'Illustrative photo'), form)));
  const tags = item.tags.toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
  const rank = other => Number(other.cat === item.cat) + 2 * tags.filter(tag =>
    other.tags.toLowerCase().split(',').map(value => value.trim()).includes(tag)).length;
  const related = products.filter(value => value.id !== id && rank(value)).sort((first, second) => rank(second) - rank(first)).slice(0, 4);
  $('#related').hidden = related.length === 0;
  $('#related-grid').replaceChildren(...related.map(value => card(value)));
}

function wishlist({ products }) {
  const grid = $('#wishlist-grid');
  function draw(focusIndex) {
    const saved = wishes();
    grid.replaceChildren(...(saved.length ? saved.map(id => {
      const item = products.find(value => value.id === id);
      const remove = button('Remove', () => {
        if (!write('wish', wishes().filter(value => value !== id))) return;
        draw(saved.indexOf(id));
        toast('Removed from your wishlist.');
      });
      remove.setAttribute('aria-label', 'Remove ' + (item?.name || 'unavailable item') + ' from wishlist');
      if (!item) return node('article', { className: 'panel' }, node('h2', {}, 'Unavailable item'), remove);
      const move = button('Move to bag', () => {
        if (!addBag(id, 1, item.cat === 'cakes' ? 1000 : 0)) return;
        if (write('wish', wishes().filter(value => value !== id))) draw(saved.indexOf(id));
      });
      move.setAttribute('aria-label', 'Move ' + item.name + ' to bag');
      return card(item, [move, remove]);
    }) : [notice('Your wishlist is empty', 'Save a favourite from any product page.', link('Browse the menu', '/shop.html'))]));
    if (focusIndex !== undefined) {
      const targets = grid.querySelectorAll('button, a');
      targets[Math.min(focusIndex, targets.length - 1)]?.focus();
    }
  }
  draw();
  window.addEventListener('storage', event => { if (event.key === keys.wish || event.key === null) draw(); });
}

function prefill(form) {
  const profile = read('profile', {});
  if (typeof profile?.name === 'string') form.elements.namedItem('name').value = profile.name;
  if (typeof profile?.phone === 'string' && validPhone(profile.phone)) form.elements.phone.value = profile.phone;
  if (form.elements.date) form.elements.date.min = localDate();
}

const validPhone = value => /^\+?[\d ()-]{8,22}$/.test(value.trim())
  && /^\d{8,15}$/.test(value.replace(/\D/g, ''));

function profile() {
  const form = $('#profile-form');
  prefill(form);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(form);
    const name = values.get('name').trim();
    const phone = values.get('phone').trim();
    if (name.length < 2 || !validPhone(phone)) return formError(form, 'Enter your name and a valid phone number.');
    formError(form);
    if (write('profile', { name, phone })) toast('Checkout details saved on this device.');
  });
  $('#clear-profile').addEventListener('click', () => {
    if (!write('profile', null)) return;
    form.reset();
    formError(form);
    toast('Saved checkout details removed.');
  });
}

async function idempotency(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte =>
    byte.toString(16).padStart(2, '0')).join('');
  const storageKey = 'softCakeRequest:' + payload.kind;
  let pending;
  try { pending = JSON.parse(sessionStorage.getItem(storageKey)); } catch { /* storage may be disabled */ }
  if (pending?.digest === digest) return { key: pending.key, storageKey };
  const key = crypto.randomUUID();
  try { sessionStorage.setItem(storageKey, JSON.stringify({ key, digest })); } catch { /* this tab can still submit */ }
  return { key, storageKey };
}

function receipt(result, kind, review) {
  const summary = node('div', { className: 'order-summary', tabindex: 0 });
  const [brand, title, reference, ...sections] = result.summary.split('\n');
  summary.append(node('p', { className: 'eyebrow' }, brand.replaceAll('*', '')),
    node('h2', {}, title.replaceAll('*', '')),
    node('p', { className: 'muted' }, reference.slice(0, -result.reference.length), node('span', { 'data-reference': true }, result.reference)));
  for (const line of sections) {
    const heading = ['*Order details*', '*Cake design*', '*Bill summary*', '*Customer details*'].includes(line);
    const total = line.startsWith('Estimated total: ');
    summary.append(node(heading ? 'h3' : 'p', { className: total ? 'bill-total' : undefined }, heading ? line.slice(1, -1) : line));
  }
  const copy = button('Copy order details', async () => {
    try {
      await navigator.clipboard.writeText(result.summary);
      toast('Order details copied.');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(summary);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      toast('Details selected. Use Copy on your device.');
    }
  }, 'button secondary');
  const draft = node('a', { href: result.whatsapp, className: 'button primary', target: '_blank',
    rel: 'noopener noreferrer', onclick: () => { draft.textContent = 'Open WhatsApp again'; }
  }, result.copyRequired ? 'Open WhatsApp to paste' : 'Open WhatsApp draft');
  const area = $('#request-receipt');
  area.replaceChildren(node('p', { className: 'eyebrow' }, kind === 'custom' ? 'INQUIRY SAVED' : 'REQUEST SAVED'),
    summary,
    node('p', { role: 'status' }, result.copyRequired
      ? 'This request is too long for a prefilled link. Copy the details, open WhatsApp, paste them into the chat and press Send.'
      : 'Open WhatsApp to share these details. Review the draft and press Send. The bakery will confirm the date, final price and payment arrangements.'),
    ...(kind === 'custom' ? [node('p', {}, 'You can attach an inspiration photo in the WhatsApp conversation.')] : []),
    node('div', { className: 'button-row' },
      draft, copy, button('Review and edit', review, 'button secondary'),
      button('Copy reference', () => copyReference(result.reference), 'button secondary')),
    link('Back to the bakery menu', '/shop.html', 'text-link'));
  area.hidden = false;
  area.focus({ preventScroll: true });
  area.scrollIntoView({ block: 'start' });
  document.dispatchEvent(new Event('softcake:request'));
}

function submission(form, kind, extra, onSuccess, onConflict) {
  let pending = null;
  const draftKey = 'softCakeDraft:' + kind;
  const expiry = new Date(localDate() + 'T00:00:00Z');
  expiry.setUTCDate(expiry.getUTCDate() + 366);
  form.elements.date.max = expiry.toISOString().slice(0, 10);
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey));
    if (saved?.expires > Date.now()) {
      for (const control of form.elements) {
        if (!Object.hasOwn(saved.values, control.name)) continue;
        const value = saved.values[control.name];
        if (control.type === 'radio' || control.type === 'checkbox') control.checked = value.includes(control.value);
        else control.value = value[0];
      }
      form.dispatchEvent(new Event('change'));
      for (const name of ['flavor', 'weight', 'wording']) form.elements[name]?.dispatchEvent(new Event('input', { bubbles: true }));
    } else sessionStorage.removeItem(draftKey);
  } catch { /* Tab storage is optional. */ }
  form.addEventListener('input', () => {
    const data = new FormData(form);
    data.delete('consent');
    const values = Object.fromEntries([...data.keys()].map(key => [key, data.getAll(key)]));
    try { sessionStorage.setItem(draftKey, JSON.stringify({ values, expires: Date.now() + 3600000 })); }
    catch { /* Keep the form usable without storage. */ }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending?.busy) return;
    const values = new FormData(form);
    const send = $('button:not([type="button"])', form);
    const name = values.get('name').trim();
    const phone = values.get('phone').trim();
    formError(form);
    if (name.length < 2 || !validPhone(phone)) return formError(form, 'Enter your name and a valid phone number.');
    let payload;
    try {
      payload = { kind, name, phone, date: values.get('date'), consent: values.has('consent'), time: values.get('time'), notes: values.get('notes'), ...extra(values) };
    } catch (error) {
      return formError(form, error.message);
    }
    const fingerprint = JSON.stringify(payload);
    if (pending?.fingerprint !== fingerprint) pending = { fingerprint };
    pending.busy = true;
    send.disabled = true;
    const label = send.textContent;
    send.textContent = 'Saving…';
    try {
      pending.id ??= await idempotency(payload);
      const result = await api('/api/requests', { method: 'POST', data: { ...payload, key: pending.id.key } });
      const review = onSuccess();
      receipt(result, kind, () => {
        $('#request-receipt').hidden = true;
        review();
        form.elements.namedItem('name').focus();
      });
    } catch (error) {
      if (error.status === 409 && onConflict) {
        try {
          await onConflict();
          formError(form, 'Your bag has been refreshed. Review the items and estimate before continuing.');
        } catch {
          formError(form, error.message);
        }
      } else {
        formError(form, error.message);
      }
    } finally {
      pending.busy = false;
      send.disabled = false;
      send.textContent = label;
      form.dispatchEvent(new Event('requestsettled'));
    }
  });
}

function custom() {
  const form = $('#custom-form');
  prefill(form);
  setupCustomPreview(form);
  form.addEventListener('change', () => {
    const delivery = form.elements.fulfillment.value === 'delivery';
    $('#address-field').hidden = !delivery;
    form.elements.address.required = delivery;
  });
  submission(form, 'custom', values => ({
    flavor: values.get('flavor'), weight: Number(values.get('weight')), wording: values.get('wording'),
    occasion: values.get('occasion'), theme: values.get('theme'), colors: values.get('colors'),
    budget: values.get('budget'), fulfillment: values.get('fulfillment'), address: values.get('address'),
    addons: values.getAll('addons')
  }), () => {
    form.hidden = true;
    $('.custom-aside').hidden = true;
    return () => {
      form.hidden = false;
      $('.custom-aside').hidden = false;
    };
  });
}

function cart(catalog) {
  let products = new Map(catalog.products.map(item => [item.id, item]));
  const form = $('#order-form');
  const load = $('#bag-loading');
  const layout = $('#bag-layout');
  const area = $('#bag-items');
  const dialog = $('#remove-dialog');
  let focusAfterRemove;
  let pendingRemove;
  let finished = false;

  const fulfilment = () => form.elements.fulfillment.value;
  const productFor = line => {
    const item = products.get(line.id);
    if (!item || (item.cat === 'cakes' ? line.grams < 50 : line.grams !== 0)) return null;
    return item;
  };

  function totals(lines = bag()) {
    const subtotal = lines.reduce((sum, line) => {
      const item = productFor(line);
      return sum + (item ? unitPrice(item, line.grams) * line.qty : 0);
    }, 0);
    const fee = fulfilment() === 'delivery' ? catalog.delivery : 0;
    const address = $('#address-field');
    address.hidden = fulfilment() !== 'delivery';
    form.elements.address.required = !address.hidden;
    $('#order-submit').disabled = lines.some(line => !productFor(line)) || !lines.length || lines.length > 20;
    $('#bag-totals').replaceChildren(...[
      ['Subtotal', subtotal], ['Delivery estimate', fee], ['Estimated total', subtotal + fee]
    ].map(([label, value]) => node('div', {}, node('dt', {}, label), node('dd', {}, money(value)))));
    return subtotal + fee;
  }

  function editCake(line, index) {
    const dialog = node('dialog', { className: 'panel cake-editor', 'aria-label': 'Edit cake' });
    const weight = node('input', { type: 'number', min: 0.05, max: 50, step: 0.001, required: true, value: line.grams / 1000 });
    const estimate = node('p', { role: 'status' });
    const editor = node('form', { className: 'checkout-panel' }, node('h2', {}, productFor(line).name),
      node('label', {}, 'Weight per cake (kg)', weight), cakeOptions(line), estimate,
      node('div', { className: 'button-row' }, node('button', { className: 'button primary' }, 'Save changes'),
        button('Cancel', () => dialog.close())));
    function update() {
      estimate.textContent = weight.validity.valid ? 'Item total ' + money(unitPrice(productFor(line), Math.round(weight.valueAsNumber * 1000)) * line.qty) : 'Check the weight.';
    }
    weight.addEventListener('input', update);
    update();
    editor.addEventListener('submit', event => {
      event.preventDefault();
      const lines = bag();
      const current = lines.findIndex(value => lineKey(value) === lineKey(line));
      if (current < 0) return dialog.close();
      const next = { id: line.id, qty: lines[current].qty, grams: Math.round(weight.valueAsNumber * 1000),
        ...personalisation(Object.fromEntries(new FormData(editor))) };
      const match = lines.find((value, i) => i !== current && lineKey(value) === lineKey(next));
      if (match) {
        if (match.qty + next.qty > 99) {
          estimate.textContent = 'Matching cakes would exceed 99 units. Reduce the quantity first.';
          return;
        }
        match.qty += next.qty;
        lines.splice(current, 1);
      } else lines[current] = next;
      if (write('bag', lines)) {
        dialog.close();
        redraw(index);
        toast('Cake updated.');
      }
    });
    dialog.append(editor);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove());
    dialog.showModal();
  }

  function redraw(focusIndex) {
    if (finished) return;
    const lines = bag();
    layout.hidden = !lines.length;
    load.hidden = Boolean(lines.length);
    if (!lines.length) {
      load.replaceChildren(notice('Your bag is empty', 'Find something you’d like us to bake.',
        link('Browse the menu', '/shop.html')));
      if (focusIndex !== undefined) $('#bag-loading a')?.focus();
      return;
    }
    $('#bag-loading').hidden = true;
    area.replaceChildren(...lines.map((line, index) => {
      const item = productFor(line);
      const key = lineKey(line);
      const quantity = item && quantityStepper(line.qty, item.name);
      let savedQuantity = line.qty;
      const price = node('p', { className: 'item-price' }, item ? money(unitPrice(item, line.grams) * line.qty) : '');
      quantity?.input?.addEventListener('change', () => {
        if (!quantity.input.reportValidity()) {
          quantity.setValue(savedQuantity);
          return;
        }
        const qty = quantity.input.valueAsNumber;
        if (!write('bag', bag().map(value => lineKey(value) === key ? { ...value, qty } : value))) {
          quantity.setValue(savedQuantity);
          return;
        }
        savedQuantity = qty;
        updateBadge();
        price.textContent = money(unitPrice(item, line.grams) * qty);
        totals();
      });
      const remove = button('Remove', () => {
        pendingRemove = key;
        focusAfterRemove = index;
        dialog.returnValue = 'cancel';
        dialog.showModal();
      });
      remove.setAttribute('aria-label', 'Remove ' + (item?.name || 'unavailable item') + ' from bag');
      remove.dataset.removeItem = '';
      return node('article', { className: 'bag-item' }, picture(item || {}),
        node('div', {}, node('h2', {}, item ? link(item.name, detailURL(item.id), 'item-link') : 'Unavailable item'),
          node('p', { className: 'muted' }, item ? (line.grams ? weightLabel(line.grams) : 'Standard') : 'Remove this item before continuing.'),
          item && node('small', { className: 'muted' }, money(unitPrice(item, line.grams)) + ' each'),
          line.message && node('p', {}, 'Message: ' + line.message),
          line.decoration && node('p', {}, 'Decoration: ' + line.decoration),
          price, node('div', { className: 'button-row' }, quantity?.control,
            item && line.grams > 0 && button('Edit cake', () => editCake(line, index)), remove)));
    }));
    totals(lines);
    if (focusIndex !== undefined) {
      const targets = area.querySelectorAll('[data-remove-item]');
      targets[Math.min(focusIndex, targets.length - 1)]?.focus();
    }
  }

  prefill(form);
  form.elements.date.min = catalog.today;
  redraw();
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'remove') return;
    if (write('bag', bag().filter(line => lineKey(line) !== pendingRemove))) {
      updateBadge();
      redraw(focusAfterRemove);
      toast('Item removed from your bag.');
    }
  });
  form.addEventListener('change', () => totals());
  form.addEventListener('requestsettled', () => { if (!finished) totals(); });
  window.addEventListener('storage', event => { if (event.key === keys.bag || event.key === null) redraw(); });
  submission(form, 'order', values => {
    const lines = bag();
    if (!lines.length) throw new Error('Add an item before continuing.');
    if (lines.some(line => !productFor(line))) throw new Error('Remove unavailable items before continuing.');
    return { fulfillment: fulfilment(), address: fulfilment() === 'delivery' ? values.get('address') : '', expected: totals(lines), lines };
  }, () => {
    finished = true;
    layout.hidden = true;
    return () => {
      finished = false;
      redraw();
    };
  }, async () => {
    const latest = await api('/api/catalog');
    products = new Map(latest.products.map(item => [item.id, item]));
    catalog.delivery = latest.delivery;
    redraw();
  });
}

setMobileNav();
setupLuxe(detailURL, priceLabel);
updateBadge();
window.addEventListener('pageshow', () => { updateBadge(); refreshWishButtons(); });
window.addEventListener('storage', event => {
  if (event.key === keys.bag || event.key === null) updateBadge();
  if (event.key === keys.wish || event.key === null) refreshWishButtons();
});
const loaders = { index: ['#featured', home], shop: ['#shop-grid', shop], 'product-details': ['#product-detail', details],
  wishlist: ['#wishlist-grid', wishlist], cart: ['#bag-loading', cart] };
if (loaders[page]) catalogLoader(...loaders[page]);
if (page === 'custom-cake') custom();
if (page === 'login') profile();
