import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture, passwords } from './fixture.mjs';
import { today } from '../server/validation.mjs';

let browser;
let fx;
const evidence = process.env.SOFT_CAKE_SCREENSHOTS;
const assertVisible = locator => locator.waitFor({ state: 'visible', timeout: 5000 });
const choice = process.env.SOFT_CAKE_BROWSER || 'chrome';

before(async () => {
  fx = await fixture();
  const browserType = { chromium, firefox, webkit }[choice] || chromium;
  browser = await browserType.launch(['chrome', 'msedge'].includes(choice) ? { channel: choice } : {});
  if (evidence) await mkdir(evidence, { recursive: true });
});
after(async () => {
  await browser?.close();
  await fx?.close();
});

async function open(t, width = 1365, height = 900, reducedMotion = 'reduce') {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion, acceptDownloads: true });
  await context.route(url => url.origin === 'https://www.google.com' && url.pathname === '/maps/embed', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><head><title>Soft Cake map</title></head><body><main><h1>Soft Cake map</h1></main></body></html>' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (/Content Security Policy/i.test(message.text())) errors.push(message.text()); });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(6000);
  return page;
}

async function screenshot(page, name) {
  if (evidence) await page.screenshot({ path: join(evidence, name + '-' + choice + '.png'), fullPage: true });
}

async function axe(page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  assert.deepEqual(violations.map(issue => [issue.id, issue.nodes.map(node => node.target)]), []);
}

const go = (page, path) => page.goto(fx.origin + path);

test('responsive storefront, keyboard navigation, motion preference and accessibility', async t => {
  for (const width of [320, 375, 390, 768, 1024, 1365, 1440, 1920]) {
    await t.test(width + ' px', async inner => {
      const page = await open(inner, width);
      for (const path of ['/', '/shop.html?cat=cakes', '/product-details.html?id=502', '/wishlist.html', '/cart.html', '/custom-cake.html', '/login.html', '/privacy.html']) {
        await go(page, path);
        await assertVisible(page.getByRole('heading', { level: 1 }));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, path);
      }
      await go(page, '/');
      await assertVisible(page.getByRole('heading', { name: 'Bakery favourites' }));
      if (width <= 390) {
        const menu = page.getByRole('button', { name: 'Open menu' });
        await menu.focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Menu');
        await page.keyboard.press('Escape');
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Open menu');
        const header = page.locator('.site-header');
        await page.evaluate(() => scrollTo(0, 220));
        assert.ok(Math.abs(await header.evaluate(element => element.getBoundingClientRect().top)) <= 1);
        await page.evaluate(() => scrollTo(0, 0));
      }
      assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      if (width === 390 || width === 1365) {
        await assertVisible(page.getByRole('link', { name: /Chocolate Cake.*LKR/ }));
        await axe(page);
        await screenshot(page, 'home-' + width);
      }
      if (width === 390) {
        await go(page, '/custom-cake.html');
        await axe(page);
        await screenshot(page, 'custom-mobile');
      }
    });
  }
});

test('catalog filtering, deep links, quantity, saved items, guest details, and checkout', async t => {
  const page = await open(t, 390, 844);
  await go(page, '/shop.html?cat=cakes');
  await assertVisible(page.getByRole('status').filter({ hasText: '3 products' }));
  await page.getByLabel('Max price (LKR)').fill('1400');
  await assertVisible(page.getByRole('status').filter({ hasText: '1 product' }));
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Search the menu').fill('cupcake');
  await page.getByLabel('Sort by').selectOption('desc');
  assert.match(await page.locator('#shop-grid h3').first().textContent(), /Choc Cupcake/);
  await page.getByRole('link', { name: 'Cakes', exact: true }).first().click();
  await assertVisible(page.getByRole('heading', { name: 'No matches' }));
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await page.getByRole('link', { name: 'Cakes', exact: true }).first().click();
  await page.getByLabel('Craving').selectOption('chocolate');
  await assertVisible(page.getByRole('status').filter({ hasText: '1 product' }));
  await page.getByRole('link', { name: /Chocolate Cake.*LKR/ }).click();
  await page.getByLabel('Quantity', { exact: true }).fill('2');
  await page.getByLabel('Weight per cake (kg)').fill('1.25');
  await assertVisible(page.getByRole('status').filter({ hasText: 'LKR 4,250' }));
  await page.getByRole('button', { name: 'Save to wishlist' }).click();
  await page.getByRole('button', { name: 'Add to bag' }).click();
  await page.getByRole('link', { name: 'Wishlist', exact: true }).click();
  await page.getByRole('button', { name: 'Move Chocolate Cake to bag' }).click();
  await assertVisible(page.getByRole('heading', { name: 'Your wishlist is empty' }));
  await page.getByRole('link', { name: 'Checkout details', exact: true }).first().click();
  await page.getByLabel('Full name').fill('Amaya & Nimal');
  await page.getByLabel('Phone number').fill('077 123 4567');
  await page.getByRole('button', { name: 'Save details' }).click();
  await assertVisible(page.getByRole('status').filter({ hasText: 'Checkout details saved' }));
  await page.getByRole('link', { name: /Shopping bag/ }).click();
  await assertVisible(page.getByRole('heading', { name: 'Request your order' }));
  assert.equal(await page.getByLabel('Your name').inputValue(), 'Amaya & Nimal');
  await page.getByRole('button', { name: 'Remove Chocolate Cake from bag' }).last().click();
  await page.getByRole('button', { name: 'Keep item' }).click();
  assert.equal(await page.getByRole('button', { name: 'Remove Chocolate Cake from bag' }).count(), 2);
  await page.getByRole('button', { name: 'Remove Chocolate Cake from bag' }).last().click();
  await page.getByRole('button', { name: 'Remove item', exact: true }).click();
  await page.getByRole('radio', { name: 'Delivery' }).check();
  await page.getByLabel('Delivery address').fill('65 Cakes & Sweets Lane');
  await page.getByLabel('Date needed').fill(today());
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  await axe(page);
  await page.getByRole('button', { name: 'Review bill for WhatsApp' }).click();
  const draft = page.getByRole('link', { name: 'Open WhatsApp draft' });
  await assertVisible(draft);
  const url = new URL(await draft.getAttribute('href'));
  assert.equal(url.host, 'wa.me');
  assert.match(url.searchParams.get('text'), /Estimated total: LKR 4,600/);
  assert.match(url.searchParams.get('text'), /Amaya & Nimal/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('softCakeCart')).length), 1);
  await go(page, '/login.html');
  await page.getByRole('button', { name: 'Remove saved details' }).click();
  assert.equal(await page.getByLabel('Full name').inputValue(), '');
});

test('personalised cakes survive edits, reload and WhatsApp handoff', async t => {
  const page = await open(t, 375, 812);
  await go(page, '/product-details.html?id=502');
  await page.getByText('Personalise your cake').click();
  for (const message of ['සුබ දවසක් & ♥', 'For Amaya']) {
    await page.getByLabel('Cake message').fill(message);
    await page.getByRole('button', { name: 'Add to bag' }).click();
  }
  await go(page, '/cart.html');
  await page.getByRole('button', { name: 'Edit cake' }).last().click();
  const editor = page.getByRole('dialog', { name: 'Edit cake' });
  await editor.getByLabel('Weight per cake').fill('1.5');
  await editor.getByLabel('Decoration or extras').fill('Candles');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await page.getByLabel('Your name').fill('Personalised Cakes QA');
  await page.getByLabel('Phone number').fill('0775551234');
  await page.getByLabel('Date needed').fill(today());
  await page.getByLabel('Preferred time').fill('15:30');
  await page.getByLabel('Additional instructions').fill('Call first\nSide gate');
  await page.reload();
  await assertVisible(page.getByText('Message: For Amaya', { exact: true }));
  assert.equal(await page.getByLabel('Preferred time').inputValue(), '15:30');
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  await page.getByRole('button', { name: 'Review bill for WhatsApp' }).click();
  const draft = page.getByRole('link', { name: 'Open WhatsApp draft' });
  await assertVisible(draft);
  const url = new URL(await draft.getAttribute('href'));
  assert.equal(url.origin + url.pathname, 'https://wa.me/94704287604');
  for (const part of ['සුබ දවසක් & ♥', 'For Amaya', '1.5 kg', 'Candles', '15:30', 'Call first\nSide gate', 'Estimated total: LKR 4,250']) {
    assert.ok(url.searchParams.get('text').includes(part), part);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await axe(page);
  await page.context().route('https://wa.me/**', route => route.fulfill({ body: 'Intercepted draft' }));
  const opened = page.waitForEvent('popup');
  await draft.click();
  await (await opened).close();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('softCakeCart')).length), 2);
  await page.getByRole('button', { name: 'Review and edit' }).click();
  await page.getByLabel('Additional instructions').fill('සිංහල '.repeat(70));
  await page.getByRole('button', { name: 'Review bill for WhatsApp' }).click();
  await assertVisible(page.getByRole('link', { name: 'Open WhatsApp to paste' }));
  assert.ok((await page.locator('.order-summary').textContent()).includes('සිංහල '.repeat(69)));
  await assertVisible(page.getByRole('button', { name: 'Copy order details' }));
});

test('custom cake inquiry, legacy data, unavailable product, and recoverable loading failure', async t => {
  const page = await open(t);
  await go(page, '/custom-cake.html');
  await page.getByLabel('Your name').fill('Nimal');
  await page.getByLabel('Phone number').fill('077 555 1234');
  await page.getByLabel('Date needed').fill(today());
  await page.getByLabel('Flavour').selectOption('Ribbon Cake');
  await page.getByLabel('Weight (kg)').fill('1.5');
  await page.getByLabel('Candles').check();
  await page.getByLabel('Design notes').fill('Pink & cream');
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  await page.getByRole('button', { name: 'Create cake inquiry' }).click();
  const link = page.getByRole('link', { name: 'Open WhatsApp draft' });
  await assertVisible(link);
  assert.match(new URL(await link.getAttribute('href')).searchParams.get('text'), /Pink & cream/);
  const reference = await page.locator('[data-reference]').textContent();
  assert.match(reference, /^SC-[A-F0-9]{12}$/);
  await page.getByRole('button', { name: 'Copy reference' }).click();
  await assertVisible(page.getByRole('status').filter({ hasText: /reference copied|reference is selected/i }));
  await page.evaluate(() => {
    localStorage.setItem('softCakeCart', JSON.stringify([{ id: 502, size: '1.5kg', qty: 2, total: 123 }, { id: 990, qty: 1 }]));
    localStorage.setItem('softCakeWish', '[{"id":501}]');
  });
  await go(page, '/cart.html');
  await assertVisible(page.getByText('1.5 kg', { exact: true }));
  await assertVisible(page.getByRole('heading', { name: 'Unavailable item' }));
  assert.equal(await page.getByRole('button', { name: 'Review bill for WhatsApp' }).isDisabled(), true);
  await go(page, '/wishlist.html');
  await assertVisible(page.getByRole('heading', { name: 'Butter Cake' }));
  await go(page, '/product-details.html?id=9999');
  await assertVisible(page.getByRole('heading', { name: 'Product unavailable' }));
  await page.route('**/api/catalog', route => route.abort(), { times: 1 });
  await go(page, '/shop.html');
  await page.getByRole('button', { name: 'Try again' }).click();
  await assertVisible(page.getByRole('status').filter({ hasText: '18 products' }));
});

test('cart refreshes stale prices and preserves checkout details', async t => {
  const page = await open(t);
  await go(page, '/product-details.html?id=501');
  await page.getByRole('button', { name: 'Add to bag' }).click();
  await go(page, '/cart.html');
  await page.getByLabel('Your name').fill('Price Review');
  await page.getByLabel('Phone number').fill('077 123 4567');
  await page.getByLabel('Date needed').fill(today());
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  const updatePrice = fx.db.prepare('UPDATE products SET price_cents=? WHERE id=501');
  updatePrice.run(155000);
  try {
    await page.getByRole('button', { name: 'Review bill for WhatsApp' }).click();
    await assertVisible(page.getByRole('alert').filter({ hasText: 'Your bag has been refreshed' }));
    assert.equal(await page.getByLabel('Your name').inputValue(), 'Price Review');
    await assertVisible(page.locator('#bag-totals').getByText('LKR 1,550').last());
    await page.getByRole('button', { name: 'Review bill for WhatsApp' }).click();
    await assertVisible(page.getByRole('link', { name: 'Open WhatsApp draft' }));
  } finally {
    updatePrice.run(130000);
  }
});

async function signIn(page, role) {
  await go(page, '/admin.html');
  await page.getByLabel('Username').fill(role);
  await page.getByLabel('Password').fill(passwords[role]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await assertVisible(page.getByRole('heading', { name: 'Bakery overview' }));
}

test('owner operations, product removal, reports, import/export and sign out', async t => {
  const page = await open(t);
  // This request uses only the local test server. The browser never sends a WhatsApp message.
  await page.request.post(fx.origin + '/api/requests', {
    headers: { Origin: fx.origin },
    data: { kind: 'custom', name: 'Test Customer', phone: '0775551234', date: today(),
      key: 'BrowserTestRecord1234567890000', consent: true, flavor: 'Butter Cake', weight: 2, addons: [] }
  });
  await signIn(page, 'owner');
  await assertVisible(page.getByRole('heading', { name: 'Requests over time' }));
  await axe(page);
  await screenshot(page, 'admin-overview');
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download daily totals CSV' }).click();
  assert.match((await report).suggestedFilename(), /\.csv$/);
  await page.getByRole('link', { name: 'Requests', exact: true }).click();
  await page.getByLabel('Name or reference').fill('Test Customer');
  await page.getByRole('button', { name: 'Find requests' }).click();
  await page.getByRole('button', { name: /Open request SC/ }).click();
  await page.getByLabel('Update status').selectOption('confirmed');
  await page.getByRole('button', { name: 'Save status' }).click();
  await assertVisible(page.getByText('Custom cake · Confirmed', { exact: true }));
  await page.getByRole('button', { name: 'Close request' }).click();
  await page.getByRole('link', { name: 'Catalog', exact: true }).click();
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('QA Test Cake');
  await page.getByLabel('Price (LKR)').fill('500');
  await page.getByLabel(/New image/).setInputFiles('public/assets/soft-cake-logo.webp');
  await page.getByRole('button', { name: 'Save product' }).click();
  const saved = page.getByRole('status').filter({ hasText: 'Product saved' });
  const productError = page.locator('#editor .form-error');
  await assertVisible(saved.or(page.locator('#editor .form-error:visible')));
  assert.equal(await saved.isVisible(), true, await productError.textContent());
  await page.getByLabel('Search products').fill('QA Test Cake');
  await page.getByRole('button', { name: 'Edit QA Test Cake' }).click();
  await page.getByRole('checkbox', { name: 'Published' }).uncheck();
  await page.getByRole('button', { name: 'Save product' }).click();
  await assertVisible(page.getByText('Archived', { exact: true }).last());
  const remove = page.getByRole('button', { name: 'Remove QA Test Cake' });
  page.once('dialog', dialog => dialog.dismiss());
  await remove.click();
  await assertVisible(remove);
  page.once('dialog', dialog => dialog.accept());
  await remove.click();
  await assertVisible(page.getByRole('heading', { name: 'No products found' }));
  await page.getByRole('button', { name: 'Import JSON' }).click();
  await page.getByLabel('Catalog JSON').setInputFiles({
    name: 'legacy.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([{ id: 700, name: 'QA Imported Snack', price: 100, cat: 'savoury' }]))
  });
  await page.getByRole('checkbox', { name: /apply this file/ }).check();
  await page.getByRole('button', { name: 'Apply import' }).click();
  await assertVisible(page.getByRole('status').filter({ hasText: 'Imported 1 product' }));
  const exported = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export catalog' }).click();
  assert.equal((await exported).suggestedFilename(), 'soft-cake-catalog.json');
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await assertVisible(page.getByText('catalog import', { exact: true }));
  await assertVisible(page.getByText('catalog removed', { exact: true }));
  await page.getByRole('button', { name: 'Sign out' }).click();
  await assertVisible(page.getByRole('heading', { name: 'Sign in to the bakery' }));
  await page.reload();
  await assertVisible(page.getByRole('heading', { name: 'Sign in to the bakery' }));
});

test('staff dashboard and responsive role controls', async t => {
  const page = await open(t, 390, 844);
  await signIn(page, 'staff');
  assert.equal(await page.getByRole('link', { name: 'Activity', exact: true }).count(), 0);
  await page.getByRole('link', { name: 'Catalog', exact: true }).click();
  await assertVisible(page.getByText(/matching products/));
  assert.equal(await page.getByRole('button', { name: 'Add product' }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await axe(page);
});


test('luxury storefront search, quick view, saves, recent products and serving calculator', async t => {
  const page = await open(t, 1365, 900, 'no-preference');
  await go(page, '/shop.html?cat=cakes');
  const search = page.getByRole('button', { name: 'Search the bakery menu' });
  await assertVisible(search);
  await page.keyboard.press('/');
  const searchDialog = page.getByRole('dialog', { name: 'Find a bakery item' });
  const searchInput = searchDialog.getByRole('searchbox');
  await searchInput.fill('chocolate cake');
  const result = searchDialog.getByRole('link', { name: /Chocolate Cake.*LKR/ });
  await assertVisible(result);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '/product-details.html?id=502');
  await page.keyboard.press('Escape');
  await searchDialog.waitFor({ state: 'hidden' });

  const products = page.locator('#shop-grid');
  const card = products.locator('.product-card').filter({ has: page.getByRole('heading', { name: 'Chocolate Cake' }) });
  const firstCard = products.locator('.product-card').first();
  await firstCard.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const bounds = await firstCard.boundingBox();
  await page.mouse.move(bounds.x - 12, bounds.y + 45);
  await page.waitForFunction(() => document.querySelector('#shop-grid .product-card')?.classList.contains('pointer-near'));
  assert.equal(await card.locator('a').evaluate(link => getComputedStyle(link).textDecorationLine), 'none');
  const heart = card.getByRole('button', { name: 'Save Chocolate Cake to wishlist' });
  await heart.click();
  assert.equal(await card.getByRole('button', { name: 'Remove Chocolate Cake from wishlist' }).getAttribute('aria-pressed'), 'true');

  const quick = card.getByRole('button', { name: 'Quick view of Chocolate Cake' });
  await quick.click();
  const preview = page.getByRole('dialog', { name: 'Chocolate Cake' });
  await preview.getByLabel('Quantity', { exact: true }).fill('2');
  await preview.getByLabel('Weight per cake (kg)').fill('1.25');
  await assertVisible(preview.getByRole('status').filter({ hasText: 'LKR 4,250' }));
  await preview.getByRole('button', { name: 'Add to bag' }).click();
  await page.getByRole('button', { name: 'Close product preview' }).click();
  assert.equal(await quick.evaluate(element => document.activeElement === element), true);
  await page.getByRole('button', { name: 'Open Truffle, bakery guide' }).click();
  await assertVisible(page.getByRole('status').filter({ hasText: 'Nice pick' }));
  await page.getByRole('button', { name: 'Pause mascot motion' }).click();
  await assertVisible(page.getByRole('button', { name: 'Resume mascot motion' }));
  await page.getByRole('button', { name: 'Close bakery guide' }).click();

  await card.getByRole('link', { name: /Chocolate Cake.*LKR/ }).click();
  await assertVisible(page.getByRole('button', { name: 'Saved to wishlist' }));
  await page.getByText('Estimate serving size', { exact: true }).click();
  await page.getByLabel('Number of servings').fill('8');
  await assertVisible(page.getByText('About 125 g per serving.'));
  await go(page, '/shop.html');
  const recent = page.getByRole('region', { name: 'Recently viewed' });
  await assertVisible(recent.getByRole('heading', { name: 'Chocolate Cake' }));
  await recent.getByRole('button', { name: 'Clear history' }).click();
  await recent.waitFor({ state: 'hidden' });
});

test('gallery, occasion finder, FAQ, custom illustration and reduced-motion mascot on mobile', async t => {
  const page = await open(t, 390, 844);
  await go(page, '/');
  const footer = page.getByRole('navigation', { name: 'Information' });
  for (const link of await footer.getByRole('link').all()) {
    assert.equal(await link.evaluate(element => getComputedStyle(element).textDecorationLine), 'none');
  }
  await page.getByRole('button', { name: 'A get-together' }).click();
  const finder = page.getByRole('region', { name: 'What are you planning?' });
  await assertVisible(finder.getByRole('link', { name: 'Mini Pizza' }));
  await page.locator('[data-gallery]').first().click();
  const gallery = page.getByRole('dialog', { name: 'Cake gallery' });
  await assertVisible(gallery.getByRole('status').filter({ hasText: '1 of 3' }));
  await page.keyboard.press('ArrowRight');
  await assertVisible(gallery.getByRole('status').filter({ hasText: 'Chocolate cupcakes · 2 of 3' }));
  await page.getByRole('button', { name: 'Close cake gallery' }).click();
  await page.getByText('How do I confirm an order?', { exact: true }).click();
  await assertVisible(page.getByText('Submit your request, open the WhatsApp draft', { exact: false }));

  await go(page, '/custom-cake.html');
  await page.getByLabel('Flavour').selectOption('Chocolate Cake');
  await page.getByLabel('Weight (kg)').fill('2.5');
  await page.getByLabel('Cake inscription').fill('Happy birthday!');
  await page.getByLabel('Candles').check();
  const visual = page.getByRole('region', { name: 'Your cake preview' });
  await assertVisible(visual.getByText('2.5 kg'));
  await assertVisible(visual.getByText('Candles'));
  assert.equal(await visual.locator('.cake-stage').getAttribute('data-flavour'), 'chocolate');
  assert.equal(await visual.locator('#cake-model-inscription').textContent(), 'Happy birthday!');
  await page.getByRole('button', { name: 'Open Truffle, bakery guide' }).click();
  const mascot = page.getByRole('complementary', { name: 'Bakery guide' });
  await assertVisible(mascot.getByRole('heading', { name: 'Hi, I’m Truffle.' }));
  assert.equal(await mascot.getByRole('button', { name: 'Pause mascot motion' }).count(), 0);
  assert.equal(await mascot.locator('img').evaluate(image => image.complete && image.naturalWidth > 0), true);
  await page.keyboard.press('Escape');
  await assertVisible(page.getByRole('button', { name: 'Open Truffle, bakery guide' }));
});

test('versioned styles bypass legacy underlines on contact, gallery and product links', async t => {
  const page = await open(t);
  let oldStylesRequested = 0;
  await page.route(url => url.pathname === '/site.css' && !url.search, route => {
    oldStylesRequested++;
    return route.fulfill({ contentType: 'text/css', body: 'a, a:hover h3 { text-decoration: underline; }' });
  });
  await go(page, '/');
  await assertVisible(page.getByRole('link', { name: 'Directions' }));
  async function noUnderline(selector) {
    const links = await page.locator(selector).all();
    assert.ok(links.length > 0, selector);
    for (const link of links) {
      assert.equal(await link.evaluate(element => getComputedStyle(element).textDecorationLine), 'none');
    }
  }
  await noUnderline('.contact-links a, .gallery a, .gallery a span, .site-footer nav a');
  await go(page, '/shop.html?cat=savoury');
  const sandwich = page.locator('#shop-grid a').filter({ hasText: 'Chicken Sandwich' });
  await sandwich.hover();
  await noUnderline('#shop-grid .product-card a, #shop-grid .product-card h3');
  assert.equal(oldStylesRequested, 0);
});

test('homepage showcase supports keyboard, slide selectors and swipes with reduced motion', async t => {
  const page = await open(t, 390, 844);
  const renderingModules = [];
  page.on('request', request => {
    if (/showcase-3d\.js|\/vendor\/three/.test(request.url())) renderingModules.push(request.url());
  });
  await go(page, '/');
  const showcase = page.getByRole('region', { name: 'Bakery highlights' });
  const next = showcase.getByRole('button', { name: 'Next highlight' });
  const current = showcase.getByRole('status');
  await assertVisible(showcase.getByRole('link', { name: 'View chocolate cake', exact: true }));
  await next.click();
  await assertVisible(showcase.getByRole('link', { name: 'Design a celebration cake' }));
  assert.equal(await showcase.getByRole('button', { name: 'Show celebration cake' }).getAttribute('aria-current'), 'true');
  assert.match(await current.textContent(), /Celebration cake, slide 2 of 3/);
  await next.press('End');
  await assertVisible(showcase.getByRole('link', { name: 'View chocolate cupcakes' }));
  await next.press('ArrowRight');
  await assertVisible(showcase.getByRole('link', { name: 'View chocolate cake', exact: true }));
  await showcase.getByRole('button', { name: 'Show chocolate cupcakes' }).click();
  assert.match(await current.textContent(), /slide 3 of 3/);

  const stage = showcase.locator('.hero-photo');
  await stage.evaluate(element => {
    const touch = { pointerType: 'touch', pointerId: 12, isPrimary: true, bubbles: true };
    element.dispatchEvent(new PointerEvent('pointerdown', { ...touch, clientX: 260, clientY: 150 }));
    element.dispatchEvent(new PointerEvent('pointerup', { ...touch, clientX: 130, clientY: 148 }));
  });
  assert.match(await current.textContent(), /Chocolate cake, slide 1 of 3/);
  assert.equal(await showcase.locator('.showcase-slide:visible').count(), 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await next.click();
  await assertVisible(showcase.getByRole('link', { name: 'Design a celebration cake' }));
  assert.equal(await showcase.locator('canvas').count(), 0);
  assert.deepEqual(renderingModules, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('every menu product displays a decodable image and the éclair photo carries through to product view', async t => {
  const menuFixture = await fixture({ operators: false });
  t.after(() => menuFixture.close());
  const page = await open(t, 390, 844);
  await page.goto(menuFixture.origin + '/shop.html');
  await assertVisible(page.getByRole('status').filter({ hasText: '18 products' }));
  const cards = page.locator('#shop-grid .product-card');
  assert.equal(await cards.count(), 18);
  const pictures = cards.locator('img.product-picture');
  assert.equal(await pictures.count(), 18);
  const decoded = await pictures.evaluateAll(async images => {
    images.forEach(image => { image.loading = 'eager'; });
    return await Promise.all(images.map(async image => {
      try { await image.decode(); return image.naturalWidth >= 600; } catch { return false; }
    }));
  });
  assert.ok(decoded.every(Boolean), 'Every product card needs a working image');
  const eclair = cards.filter({ has: page.getByRole('heading', { name: 'Chocolate Éclair', exact: true }) });
  await eclair.getByRole('button', { name: 'Quick view of Chocolate Éclair' }).click();
  const quickView = page.getByRole('dialog', { name: 'Chocolate Éclair' });
  await assertVisible(quickView.getByRole('img', { name: 'Chocolate Éclair' }));
  await assertVisible(quickView.getByText('Illustrative photo'));
  await quickView.getByRole('link', { name: 'Full product details' }).click();
  await assertVisible(page.getByRole('img', { name: 'Chocolate Éclair' }));
  await assertVisible(page.getByText('Illustrative photo'));
});

test('homepage contact icons and the embedded map point to the bakery', async t => {
  const page = await open(t, 390, 844);
  await go(page, '/');
  const contact = page.locator('.contact-links');
  for (const name of ['Directions', 'WhatsApp', 'Instagram', 'Facebook']) {
    const link = contact.getByRole('link', { name, exact: true });
    await assertVisible(link);
    assert.equal((await link.textContent()).trim(), '');
    assert.equal(await link.locator('svg').count(), 1);
    const box = await link.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
  }

  const section = page.getByRole('region', { name: 'Find Soft Cake' });
  const expectedLink = 'https://maps.app.goo.gl/gDZP7xyQ6bYFudi88';
  assert.equal(await section.getByRole('link', { name: 'Open in Google Maps' }).getAttribute('href'), expectedLink);
  assert.equal(await contact.getByRole('link', { name: 'Directions' }).getAttribute('href'), expectedLink);
  const map = section.locator('iframe[title="Google Maps showing Soft Cake in Piliyandala"]');
  assert.equal(await map.getAttribute('loading'), 'lazy');
  const mapUrl = new URL(await map.getAttribute('src'));
  assert.equal(mapUrl.origin + mapUrl.pathname, 'https://www.google.com/maps/embed');
  assert.match(mapUrl.searchParams.get('pb'), /6\.811435,79\.9406814/);
  await map.scrollIntoViewIfNeeded();
  await assertVisible(section.frameLocator('iframe').getByRole('heading', { name: 'Soft Cake map' }));
  assert.ok(await map.evaluate(frame => frame.getBoundingClientRect().right <= innerWidth));
});

test('quantity buttons work in product details, quick view and the shopping bag', async t => {
  const page = await open(t, 390, 844);
  await go(page, '/product-details.html?id=502');
  const quantity = page.getByRole('spinbutton', { name: 'Quantity', exact: true });
  const decrease = page.getByRole('button', { name: 'Decrease quantity', exact: true });
  const increase = page.getByRole('button', { name: 'Increase quantity', exact: true });
  await assertVisible(quantity);
  assert.ok(await quantity.evaluate(input => parseFloat(getComputedStyle(input).fontSize) >= 16));
  assert.equal(await decrease.isDisabled(), true);
  await increase.click();
  assert.equal(await quantity.inputValue(), '2');
  await assertVisible(page.getByRole('status').filter({ hasText: 'Total LKR 3,400' }));
  await decrease.click();
  assert.equal(await quantity.inputValue(), '1');
  await quantity.fill('99');
  assert.equal(await increase.isDisabled(), true);
  await quantity.fill('2');
  await page.getByRole('button', { name: 'Add to bag' }).click();
  await go(page, '/cart.html');
  const bagQuantity = page.getByRole('spinbutton', { name: 'Quantity for Chocolate Cake' });
  await assertVisible(bagQuantity);
  await page.getByRole('button', { name: 'Increase quantity for Chocolate Cake' }).click();
  assert.equal(await bagQuantity.inputValue(), '3');
  await assertVisible(page.locator('.bag-item .item-price').getByText('LKR 5,100'));
  await page.reload();
  await assertVisible(bagQuantity);
  assert.equal(await bagQuantity.inputValue(), '3');

  await go(page, '/shop.html?cat=sweets');
  await page.locator('#shop-grid').getByRole('button', { name: 'Quick view of Chocolate Éclair' }).click();
  const quick = page.getByRole('dialog', { name: 'Chocolate Éclair' });
  await quick.getByRole('button', { name: 'Increase quantity' }).click();
  assert.equal(await quick.getByRole('spinbutton', { name: 'Quantity' }).inputValue(), '2');
  await assertVisible(quick.getByRole('status').filter({ hasText: 'Total LKR 280' }));
});

test('light is the only appearance across the storefront and bakery admin', async t => {
  const page = await open(t, 320, 844);
  const themeToggle = page.locator('.theme-toggle');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('softCakeTheme', 'dark'));
  const mode = () => page.locator('html').getAttribute('data-theme');

  await go(page, '/');
  assert.equal(await themeToggle.count(), 0);
  assert.equal(await mode(), 'light');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#fff8ef');
  assert.equal(await page.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'light');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.setViewportSize({ width: 390, height: 844 });
  await assertVisible(page.getByRole('link', { name: /Chocolate Cake.*LKR/ }));
  await page.waitForFunction(() => {
    const heading = document.querySelector('#featured .card-info h3');
    return heading && getComputedStyle(heading).color === 'rgb(51, 34, 29)';
  });
  await axe(page);
  await screenshot(page, 'light-home-390');
  await page.setViewportSize({ width: 1365, height: 900 });
  await axe(page);
  await screenshot(page, 'light-home-1365');

  await page.getByRole('link', { name: 'Explore the menu' }).click();
  assert.equal(await themeToggle.count(), 0);
  assert.equal(await mode(), 'light');
  const quick = page.getByRole('button', { name: 'Quick view of Chocolate Cake', exact: true });
  await quick.click();
  await assertVisible(page.getByRole('dialog', { name: 'Chocolate Cake' }));
  await axe(page);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/shop.html', '/product-details.html?id=502', '/wishlist.html', '/cart.html', '/custom-cake.html', '/login.html', '/privacy.html', '/missing-page']) {
    await go(page, path);
    assert.equal(await themeToggle.count(), 0);
    assert.equal(await mode(), 'light', path);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, path);
    if (path === '/custom-cake.html' || path.startsWith('/product-details')) await axe(page);
  }
  await page.reload();
  assert.equal(await themeToggle.count(), 0);
  assert.equal(await mode(), 'light');
  await signIn(page, 'staff');
  assert.equal(await themeToggle.count(), 0);
  assert.equal(await mode(), 'light');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await axe(page);

});

const heroRequest = /\/assets\/luxe-hero(?:-small)?\.webp$/;

test('the preloader uses the light palette and clears when the hero is ready', async t => {
  for (const { width, height, motion } of [
    { width: 390, height: 844, motion: 'reduce' },
    { width: 1365, height: 900, motion: 'no-preference' }
  ]) {
    await t.test(motion, async inner => {
      const page = await open(inner, width, height, motion);
      const imageGate = Promise.withResolvers();
      await page.route(heroRequest, async route => {
        await imageGate.promise;
        await route.continue();
      });
      try {
        await page.goto(fx.origin, { waitUntil: 'domcontentloaded' });
        const loader = page.locator('.page-preloader');
        await assertVisible(loader.getByRole('status').filter({ hasText: 'Loading the bakery' }));
        assert.deepEqual(await loader.boundingBox(), { x: 0, y: 0, width, height });
        assert.equal(await loader.evaluate(node => getComputedStyle(node).color), 'rgb(51, 34, 29)');
        const orbit = await loader.locator('.page-preloader-mark').evaluate(node => getComputedStyle(node, '::before').animationName);
        assert.equal(orbit, motion === 'reduce' ? 'none' : 'preloader-orbit');
        if (evidence) await page.screenshot({ path: join(evidence, 'preloader-light-' + motion + '-' + choice + '.png') });
        imageGate.resolve();
        await loader.waitFor({ state: 'detached' });
        const hero = page.locator('[data-preloader-image]');
        assert.ok(await hero.evaluate(img => img.complete && img.naturalWidth > 0));
        await page.getByRole('link', { name: 'Explore the menu' }).click();
        await assertVisible(page.getByRole('heading', { level: 1 }));
        assert.equal(await loader.count(), 0);
      } finally {
        imageGate.resolve();
      }
    });
  }
});

test('a stalled hero image cannot keep the preloader on screen', async t => {
  const page = await open(t, 390, 844);
  const imageGate = Promise.withResolvers();
  await page.route(heroRequest, async route => {
    await imageGate.promise;
    await route.abort();
  });
  try {
    await page.goto(fx.origin, { waitUntil: 'domcontentloaded' });
    const loader = page.locator('.page-preloader');
    await assertVisible(loader);
    await loader.waitFor({ state: 'detached', timeout: 4000 });
    assert.equal(await page.locator('[data-preloader-image]').evaluate(img => img.complete), false);
  } finally {
    imageGate.resolve();
  }
});
