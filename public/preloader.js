(() => {
  let loader;
  const reveal = setTimeout(() => {
    loader = document.createElement('div');
    loader.className = 'page-preloader';
    loader.innerHTML = `
      <div class="page-preloader-content">
        <div class="page-preloader-mark" aria-hidden="true">
          <img src="/assets/soft-cake-favicon.svg" alt="" width="64" height="64">
        </div>
        <span class="page-preloader-brand" aria-hidden="true">Soft Cake</span>
        <p role="status">Loading the bakery…</p>
      </div>`;
    document.body.prepend(loader);
  }, 140);
  const deadline = setTimeout(finish, 2400);

  function finish() {
    clearTimeout(reveal);
    clearTimeout(deadline);
    if (!loader || loader.classList.contains('is-leaving')) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      loader.remove();
      return;
    }
    loader.classList.add('is-leaving');
    const remove = () => loader.remove();
    loader.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' })
      .finished.then(remove, remove);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const hero = document.querySelector('[data-preloader-image]');
    if (hero) hero.decode().then(finish, finish);
    else finish();
  }, { once: true });
  document.addEventListener('focusin', finish, { once: true });
  window.addEventListener('pagehide', () => {
    clearTimeout(reveal);
    clearTimeout(deadline);
    loader?.remove();
  }, { once: true });
})();
