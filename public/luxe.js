import { $, node, api, toast } from './shared.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const art = {
  heart: 'M20.8 8.6c0 4.4-8.8 9.4-8.8 9.4S3.2 13 3.2 8.6a4.5 4.5 0 0 1 8.8-1.1 4.5 4.5 0 0 1 8.8 1.1Z',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  back: 'M20 12H5m6-6-6 6 6 6',
  close: 'm6 6 12 12M18 6 6 18',
  star: 'M12 2v20M2 12h20m-17-7 14 14M19 5 5 19'
};

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', art[name]);
  svg.append(path);
  return svg;
}

function control(label, listener, symbol) {
  return node('button', { type: 'button', className: 'icon-button modal-icon', 'aria-label': label, onclick: listener }, icon(symbol));
}

function modal(id, label) {
  let trigger;
  const heading = node('h2', { id: id + '-title' }, label);
  const body = node('div', { className: 'luxe-modal-body' });
  const dialog = node('dialog', { id, className: 'luxe-modal', 'aria-labelledby': heading.id });
  dialog.append(node('div', { className: 'modal-heading' }, heading, control('Close ' + label.toLowerCase(), () => dialog.close(), 'close')), body);
  dialog.addEventListener('close', () => {
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
        || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
  document.body.append(dialog);
  return {
    dialog, heading, body,
    open(opener) {
      if (dialog.open || document.querySelector('dialog[open]')) return false;
      trigger = opener;
      dialog.showModal();
      return true;
    }
  };
}

let catalog;
let catalogRequest;
export function supplyProducts(items) {
  catalog = items;
}

function getProducts() {
  if (catalog) return Promise.resolve(catalog);
  catalogRequest ??= api('/api/catalog').then(result => {
    catalog = result.products;
    return catalog;
  }).finally(() => { catalogRequest = null; });
  return catalogRequest;
}

function setupSearch(productURL, priceLabel) {
  const launch = $('[data-search-launch]');
  if (!launch) return;
  const view = modal('menu-search', 'Find a bakery item');
  launch.hidden = false;
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.setAttribute('aria-controls', view.dialog.id);
  const query = node('input', { type: 'search', 'aria-label': 'Search products', placeholder: 'Try chocolate or cupcake',
    autocomplete: 'off', maxlength: 100 });
  const result = node('div', { className: 'search-results' });
  const status = node('p', { className: 'muted search-status', role: 'status' });
  const viewAll = node('a', { className: 'text-link', href: '/shop.html' }, 'See the menu', icon('arrow'));
  view.body.append(query, status, result, viewAll);
  let searchId = 0;

  async function render() {
    const id = ++searchId;
    const term = query.value.trim().toLowerCase();
    status.textContent = 'Loading menu…';
    result.replaceChildren();
    viewAll.href = '/shop.html' + (term ? '?' + new URLSearchParams({ q: term }) : '');
    try {
      const products = await getProducts();
      if (searchId !== id || !view.dialog.open) return;
      const matches = term ? products.filter(product =>
        [product.name, product.cat, product.desc, product.tags].join(' ').toLowerCase().includes(term))
        .sort((a, b) => Number(b.name.toLowerCase().startsWith(term)) - Number(a.name.toLowerCase().startsWith(term)))
        : products.filter(product => product.featured);
      status.textContent = term
        ? matches.length + (matches.length === 1 ? ' match' : ' matches')
        : matches.length ? 'Featured items' : 'Enter a product name to search.';
      result.replaceChildren(...matches.slice(0, 7).map(product => {
        const row = node('a', { href: productURL(product.id) },
          node('span', {}, product.name), node('small', { className: 'muted' }, priceLabel(product)), icon('arrow'));
        return row;
      }));
    } catch (error) {
      if (searchId === id) status.textContent = error.message;
    }
  }

  function open(opener) {
    if (!view.open(opener)) return;
    query.value = '';
    query.focus();
    render();
  }

  launch.addEventListener('click', () => open(launch));
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || document.querySelector('dialog[open]')) return;
    const shortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
    const editing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]');
    if (!shortcut && (event.key !== '/' || editing || event.ctrlKey || event.altKey || event.metaKey)) return;
    event.preventDefault();
    open(document.activeElement);
  });
  query.addEventListener('input', render);
  query.addEventListener('keydown', event => {
    if (!['ArrowDown', 'Enter'].includes(event.key)) return;
    const first = $('a', result);
    if (!first) return;
    event.preventDefault();
    if (event.key === 'Enter') first.click();
    else first.focus();
  });
  result.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const current = event.target.closest('a');
    if (!current) return;
    const next = event.key === 'ArrowDown' ? current.nextElementSibling : current.previousElementSibling || query;
    if (next) { event.preventDefault(); next.focus(); }
  });
}

let quickView;
export function showProductPreview(item, content, opener) {
  quickView ??= modal('product-preview', 'Product preview');
  quickView.heading.textContent = item.name;
  quickView.body.replaceChildren(content);
  quickView.open(opener);
}

function gallery() {
  const links = [...document.querySelectorAll('[data-gallery]')];
  if (!links.length) return;
  const view = modal('gallery-view', 'Cake gallery');
  view.dialog.classList.add('gallery-modal');
  const image = node('img', { className: 'gallery-large' });
  const caption = node('p', { className: 'gallery-caption', role: 'status' });
  let index = 0;
  const move = offset => show((index + offset + links.length) % links.length);
  view.body.append(image, node('div', { className: 'gallery-controls' },
    control('Previous photo', () => move(-1), 'back'), caption, control('Next photo', () => move(1), 'arrow')));

  function show(current) {
    index = current;
    const link = links[index];
    image.alt = $('img', link).alt;
    image.src = link.href;
    caption.textContent = $('span', link).textContent + ' · ' + (index + 1) + ' of ' + links.length;
    if (!calm.matches) image.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 220 });
  }

  links.forEach((link, number) => link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    show(number);
    view.open(link);
  }));
  view.dialog.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
  let touch;
  image.addEventListener('touchstart', event => {
    touch = event.changedTouches[0].clientX;
  }, { passive: true });
  image.addEventListener('touchend', event => {
    if (touch === undefined) return;
    const distance = event.changedTouches[0].clientX - touch;
    if (Math.abs(distance) > 44) move(distance < 0 ? 1 : -1);
    touch = undefined;
  }, { passive: true });
  image.addEventListener('touchcancel', () => { touch = undefined; });
}

function motion() {
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const reactive = 'main :is(.product-card, .panel, [data-reactive], .category-grid a, .faq-list details)';
  let active;
  let pointer;
  let frame = 0;

  function reset() {
    active?.classList.remove('pointer-near');
    active = null;
  }

  function update() {
    frame = 0;
    if (!pointer || calm.matches || !fine.matches || document.querySelector('dialog[open]')) return reset();
    const { clientX: x, clientY: y, target } = pointer;
    const hit = target instanceof Element && target.closest(reactive);
    const offsets = [[-22, 0], [22, 0], [0, -22], [0, 22]];
    const card = hit || offsets.map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest(reactive)).find(Boolean);
    if (card !== active) reset();
    if (!card) return;
    const bounds = card.getBoundingClientRect();
    const horizontal = Math.max(0, Math.min(1, (x - bounds.left) / bounds.width));
    const vertical = Math.max(0, Math.min(1, (y - bounds.top) / bounds.height));
    active = card;
    card.style.setProperty('--pointer-x', Math.round(horizontal * 100) + '%');
    card.style.setProperty('--pointer-y', Math.round(vertical * 100) + '%');
    card.style.setProperty('--lean-x', ((.5 - vertical) * 4).toFixed(2) + 'deg');
    card.style.setProperty('--lean-y', ((horizontal - .5) * 4).toFixed(2) + 'deg');
    card.classList.add('pointer-near');
  }

  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || calm.matches || !fine.matches) return;
    pointer = event;
    if (!frame) frame = requestAnimationFrame(update);
  }, { passive: true });
  function clear() { pointer = null; reset(); }
  document.documentElement.addEventListener('pointerleave', clear);
  window.addEventListener('scroll', clear, { passive: true });
  window.addEventListener('blur', clear);
  calm.addEventListener('change', clear);

  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      if (!calm.matches) entry.target.animate([
        { opacity: .5, translate: '0 13px' }, { opacity: 1, translate: '0 0' }
      ], { duration: 480, easing: 'cubic-bezier(.2,.75,.25,1)' });
    }
  }, { threshold: .13 });
  document.querySelectorAll('[data-reveal]').forEach(section => observer.observe(section));
}

function mascot() {
  const image = node('img', { src: '/assets/truffle.webp', width: 88, height: 88, alt: '', decoding: 'async' });
  const toggle = node('button', { type: 'button', className: 'mascot-toggle', 'aria-label': 'Open Truffle, bakery guide',
    'aria-expanded': 'false', 'aria-controls': 'mascot-panel' }, image);
  const panel = node('section', { id: 'mascot-panel', className: 'mascot-panel', 'aria-labelledby': 'mascot-title', hidden: true });
  const caption = node('p', { role: 'status' }, 'Need a hand finding something sweet?');
  const close = control('Close bakery guide', () => setOpen(false, true), 'close');
  const pause = node('button', { type: 'button', className: 'mascot-pause' });
  let paused = false;
  try { paused = localStorage.getItem('softCakeMascotPaused') === 'true'; } catch { /* optional preference */ }
  let animation;

  function shake(action = 'wave') {
    if (calm.matches || paused) return;
    animation?.cancel();
    animation = image.animate(action === 'hop'
      ? [{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-13px) scale(1.10)' }, { transform: 'translateY(0) scale(1)' }]
      : [{ transform: 'rotate(0)' }, { transform: 'rotate(-13deg) translateY(-4px)' },
        { transform: 'rotate(11deg) translateY(-5px)' }, { transform: 'rotate(0)' }],
    { duration: 520, easing: 'cubic-bezier(.2,.75,.3,1)' });
  }

  function setOpen(open, focus = false) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', (open ? 'Close' : 'Open') + ' Truffle, bakery guide');
    if (open) { shake(); close.focus(); }
    else if (focus) toggle.focus();
  }

  function syncPause() {
    pause.textContent = paused ? 'Resume mascot motion' : 'Pause mascot motion';
    pause.hidden = calm.matches;
    if (paused || calm.matches) animation?.cancel();
  }

  pause.addEventListener('click', () => {
    paused = !paused;
    try { localStorage.setItem('softCakeMascotPaused', String(paused)); } catch { /* optional preference */ }
    syncPause();
  });
  calm.addEventListener('change', syncPause);
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  toggle.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') shake(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) setOpen(false, true);
  });
  document.addEventListener('softcake:added', () => {
    caption.textContent = 'Nice pick! It’s in your bag.';
    shake('hop');
  });
  document.addEventListener('softcake:request', () => {
    caption.textContent = 'Your request is saved. Open WhatsApp to send it.';
    shake('hop');
  });

  panel.append(node('div', { className: 'modal-heading' }, node('h2', { id: 'mascot-title' }, 'Hi, I’m Truffle.'), close),
    caption, node('div', { className: 'mascot-links' },
      node('a', { href: '/shop.html' }, 'Browse the bakery menu', icon('arrow')),
      node('a', { href: '/custom-cake.html' }, 'Plan a custom cake', icon('arrow')),
      node('a', { href: '/cart.html', 'aria-label': 'Review your bag with Truffle' }, 'Review your bag', icon('arrow'))), pause);
  document.body.append(node('aside', { className: 'mascot', 'aria-label': 'Bakery guide' }, panel, toggle));
  syncPause();
}

export function setupCustomPreview(form) {
  const preview = $('#cake-preview');
  if (!preview) return;
  const flavour = {
    'Butter Cake': 'butter', 'Chocolate Cake': 'chocolate', 'Red Velvet': 'velvet',
    'Coffee Cake': 'coffee', 'Fruit Cake': 'fruit', 'Ribbon Cake': 'ribbon'
  };
  const flavourSelect = form.elements.flavor;
  const weight = form.elements.weight;
  const wording = form.elements.wording;
  const cake = $('.cake-stage', preview);
  const summary = $('.cake-summary', preview);

  function update() {
    const addons = new FormData(form).getAll('addons');
    cake.dataset.flavour = flavour[flavourSelect.value] || 'default';
    cake.dataset.candle = String(addons.includes('Candles'));
    cake.dataset.topper = String(addons.includes('Cake Topper'));
    $('#cake-model-inscription').textContent = wording.value.trim();
    const chosenWeight = weight.validity.valid ? weight.value + ' kg' : 'Choose a valid weight';
    summary.replaceChildren(...[
      ['Flavour', flavourSelect.value || 'Choose a flavour'], ['Weight', chosenWeight],
      ['Inscription', wording.value.trim() || 'None'], ['Add-ons', addons.join(', ') || 'None']
    ].map(([term, value]) => node('div', {}, node('dt', {}, term), node('dd', {}, value))));
  }

  preview.hidden = false;
  update();
  form.addEventListener('input', event => {
    if (['flavor', 'weight', 'wording', 'addons'].includes(event.target.name)) update();
  });
}

export async function copyReference(reference) {
  try {
    await navigator.clipboard.writeText(reference);
    toast('Request reference copied.');
  } catch {
    const visibleReference = $('#request-receipt [data-reference]');
    const range = document.createRange();
    range.selectNodeContents(visibleReference);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    toast('The reference is selected. Copy it from the page.');
  }
}

export function setupLuxe(productURL, priceLabel) {
  setupSearch(productURL, priceLabel);
  gallery();
  motion();
  mascot();
}
