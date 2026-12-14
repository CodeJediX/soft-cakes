const carousel = document.querySelector('.hero-showcase');
const stage = carousel.querySelector('[data-showcase-stage]');
const slides = [...stage.querySelectorAll('[data-slide-name]')];
const controls = carousel.querySelector('.showcase-controls');
const selectors = [...controls.querySelectorAll('[data-showcase-select]')];
const count = controls.querySelector('[data-showcase-count]');
const total = controls.querySelector('[data-showcase-total]');
const status = controls.querySelector('[data-showcase-status]');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pad = number => String(number).padStart(2, '0');

let current = 0;
let transition;

function selectSlide(index, direction = index > current ? 1 : -1) {
  const next = (index + slides.length) % slides.length;
  if (next === current) return;
  transition?.cancel();
  if (slides[current].contains(document.activeElement)) selectors[next].focus();
  slides[current].hidden = true;
  current = next;
  const slide = slides[current];
  slide.hidden = false;
  selectors.forEach((selector, position) => {
    if (position === current) selector.setAttribute('aria-current', 'true');
    else selector.removeAttribute('aria-current');
  });
  count.textContent = pad(current + 1);
  status.textContent = slide.dataset.slideName + ', slide ' + (current + 1) + ' of ' + slides.length;
  if (!reducedMotion.matches && slide.animate) {
    transition = slide.animate([
      { opacity: 0.38, transform: 'translateX(' + (10 * direction) + 'px) scale(1.02)' },
      { opacity: 1, transform: 'translateX(0) scale(1)' }
    ], { duration: 440, easing: 'cubic-bezier(.22,.68,.24,1)' });
  }
}

controls.querySelector('[data-showcase-previous]').addEventListener('click', () => selectSlide(current - 1, -1));
controls.querySelector('[data-showcase-next]').addEventListener('click', () => selectSlide(current + 1, 1));
selectors.forEach((selector, index) => selector.addEventListener('click', () => selectSlide(index)));
controls.addEventListener('keydown', event => {
  const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: slides.length - 1 }[event.key];
  if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  selectSlide(next);
});
reducedMotion.addEventListener('change', () => transition?.cancel());

let swipe;
stage.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch' || !event.isPrimary || event.target.closest('a')) return;
  swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
stage.addEventListener('pointerup', event => {
  if (swipe?.id !== event.pointerId) return;
  const x = event.clientX - swipe.x;
  const y = event.clientY - swipe.y;
  swipe = null;
  if (Math.abs(x) < 45 || Math.abs(x) < Math.abs(y) * 1.4) return;
  const direction = x < 0 ? 1 : -1;
  selectSlide(current + direction, direction);
});
stage.addEventListener('pointercancel', () => { swipe = null; });
total.textContent = pad(slides.length);
controls.hidden = false;
