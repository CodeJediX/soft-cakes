import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join, dirname, basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { backup } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { settings } from '../server/index.mjs';
import { openDatabase } from '../server/database.mjs';
import { today } from '../server/validation.mjs';
import { fixture, passwords } from './fixture.mjs';

const first = { name: 'Vanilla Test Cake', price: 1450.25, cat: 'cakes', active: true, tags: 'vanilla' };
const order = (overrides = {}) => ({
  kind: 'order', name: 'Amaya & Nimal', phone: '077 123 4567', date: today(), consent: true,
  key: randomUUID(), fulfillment: 'delivery', address: '65 Cakes & Sweets Lane', expected: 460000,
  lines: [{ id: 502, qty: 2, grams: 1250 }], ...overrides
});
const custom = () => ({ kind: 'custom', name: 'Tara', phone: '+94 77 123 4567', date: today(), consent: true,
  key: randomUUID(), flavor: 'Butter Cake', weight: 1.5, addons: ['Candles'], wording: 'Happy 5th!', notes: 'Pink & cream' });

function client(fx) {
  return async (route, { method = 'GET', data, cookie, csrf, origin, headers: extraHeaders } = {}) => {
    const headers = { ...extraHeaders };
    if (method !== 'GET') headers.Origin = origin ?? fx.origin;
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const response = await fetch(fx.origin + route, { method, headers,
      body: data === undefined ? undefined : JSON.stringify(data), redirect: 'manual' });
    const parsed = response.headers.get('content-type')?.startsWith('application/json') && response.status !== 304
      ? await response.json() : await response.arrayBuffer();
    return { status: response.status, headers: response.headers, data: parsed };
  };
}

async function signIn(send, role) {
  const login = await send('/api/admin/login', { method: 'POST', data: { username: role, password: passwords[role] } });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const { csrf } = login.data;
  return { cookie: cookie.split(';')[0], csrf, method: 'POST' };
}

test('catalog seed, all public pages, health, caching and private files', async t => {
  const fx = await fixture({ operators: false });
  t.after(() => fx.close());
  const send = client(fx);
  const catalog = await send('/api/catalog');
  assert.equal(catalog.data.products.length, 18);
  assert.ok(catalog.data.products.every(item => item.img));
  assert.deepEqual(catalog.data.products.filter(p => p.cat === 'cakes').map(p => p.id), [501, 502, 503]);
  assert.equal(catalog.data.delivery, 35000);
  assert.equal((await send('/api/health')).data.status, 'ok');
  for (const path of ['/', '/index.html', '/admin.html', '/shop.html', '/product-details.html?id=502', '/cart.html',
    '/wishlist.html', '/custom-cake.html', '/login.html', '/privacy.html']) assert.equal((await send(path)).status, 200, path);
  const site = await send('/site.css');
  assert.match(site.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(site.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(site.headers.get('cache-control'), 'no-cache');
  assert.equal((await send('/site.css', { headers: { 'If-None-Match': site.headers.get('etag') } })).status, 304);
  const brotli = await send('/site.css', { headers: { 'Accept-Encoding': 'br, gzip;q=0.5' } });
  assert.equal(brotli.headers.get('content-encoding'), 'br');
  assert.ok(Number(brotli.headers.get('content-length')) < brotli.data.byteLength);
  const identity = await send('/site.css', { headers: { 'Accept-Encoding': 'br;q=0, gzip;q=0' } });
  assert.equal(identity.headers.get('content-encoding'), null);
  assert.notEqual(identity.headers.get('etag'), brotli.headers.get('etag'));
  const homepage = await send('/');
  assert.match(homepage.headers.get('content-security-policy'), /frame-src https:\/\/www\.google\.com\/maps\/embed$/);
  assert.match(Buffer.from(homepage.data).toString(), /rel="icon" type="image\/svg\+xml" href="\/assets\/soft-cake-favicon\.svg"/);
  const icon = await send('/assets/soft-cake-favicon.svg');
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
  const admin = await send('/admin.html');
  assert.match(admin.headers.get('content-security-policy'), /frame-src 'none'$/);
  const page = Buffer.from(admin.data).toString();
  assert.ok(page.includes('href="/site.css?v=' + identity.headers.get('etag').slice(1, 17) + '"'));
  assert.match(page, /src="\/admin\.js\?v=[\da-f]{16}"/);
  assert.equal((await send('/vendor/three.module.js')).status, 404);
  assert.equal((await send('/node_modules/three/package.json')).status, 404);
  assert.equal((await send('/sitemap.xml')).status, 200);
  assert.equal((await send('/product-details.html?id=99999')).status, 404);
  assert.equal((await send('/server/catalog.json')).status, 404);
  assert.equal((await send('/data/soft-cake.sqlite')).status, 404);
  assert.throws(() => settings({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://localhost' }), /HTTPS/);
});

test('guest order pricing, validation, consent, custom inquiry and concurrent retry', async t => {
  const fx = await fixture({ operators: false });
  t.after(() => fx.close());
  const send = client(fx);
  const payload = order();
  const results = await Promise.all(Array.from({ length: 3 }, () => send('/api/requests', { method: 'POST', data: payload })));
  assert.deepEqual(results.map(value => value.status).sort(), [200, 200, 201]);
  assert.equal(new Set(results.map(value => value.data.reference)).size, 1);
  const handoff = new URL(results[0].data.whatsapp);
  assert.equal(handoff.host, 'wa.me');
  assert.match(handoff.searchParams.get('text'), /Amaya & Nimal/);
  assert.match(handoff.searchParams.get('text'), /LKR 4,600/);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ expected: 1 }) })).status, 409);
  assert.equal((await send('/api/requests', { method: 'POST', data: { ...payload, name: 'Different' } })).status, 409);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ consent: false }) })).status, 400);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ date: '2020-02-01' }) })).status, 400);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ date: '2026-02-30' }) })).status, 400);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ phone: '000' }) })).status, 400);
  assert.equal((await send('/api/requests', { method: 'POST', data: order({ lines: [{ id: 9999, qty: 1, grams: 0 }] }) })).status, 409);
  assert.equal((await send('/api/requests', { method: 'POST', data: order(), origin: 'https://elsewhere.test' })).status, 403);
  const inquiry = await send('/api/requests', { method: 'POST', data: custom() });
  assert.equal(inquiry.status, 201);
  assert.equal(inquiry.data.total, null);
  assert.match(new URL(inquiry.data.whatsapp).searchParams.get('text'), /Pink & cream/);
  assert.equal(fx.db.prepare('SELECT count(*) AS count FROM requests').get().count, 2);
  assert.equal((await send('/api/requests')).status, 404);
});

test('login, origin, session expiry, CSRF, roles, request transitions, and activity', async t => {
  const fx = await fixture();
  t.after(() => fx.close());
  const send = client(fx);
  assert.equal((await send('/api/admin/requests')).status, 401);
  assert.equal((await send('/api/admin/login', { method: 'POST', data: { username: 'owner', password: 'wrong' } })).status, 401);
  const owner = await signIn(send, 'owner');
  const staff = await signIn(send, 'staff');
  assert.equal((await send('/api/admin/catalog', { ...staff, method: 'GET' })).status, 200);
  assert.equal((await send('/api/admin/catalog', { ...staff, data: first })).status, 403);
  assert.equal((await send('/api/admin/audit', { ...staff, method: 'GET' })).status, 403);
  assert.equal((await send('/api/admin/catalog', { ...owner, csrf: 'invalid', data: first })).status, 403);
  assert.equal((await send('/api/admin/catalog', { ...owner, origin: 'https://elsewhere.test', data: first })).status, 403);
  const { data: request } = await send('/api/requests', { method: 'POST', data: order() });
  const path = '/api/admin/requests/' + request.reference;
  const change = (status, current) => send(path, { ...staff, method: 'PATCH', data: { status, current } });
  assert.equal((await change('completed', 'new')).status, 409);
  assert.equal((await change('confirmed', 'new')).status, 200);
  assert.equal((await change('cancelled', 'new')).status, 409);
  assert.equal((await change('completed', 'confirmed')).status, 200);
  const filtered = await send('/api/admin/requests?status=completed&search=amaya', { ...staff, method: 'GET' });
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.requests[0].details.address, '65 Cakes & Sweets Lane');
  assert.equal(Object.hasOwn(filtered.data.requests[0], 'idempotency_key'), false);
  const report = await send('/api/admin/dashboard', { ...staff, method: 'GET' });
  assert.deepEqual(report.data.groups, [{ status: 'completed', count: 1 }]);
  assert.equal(report.headers.get('cache-control'), 'no-store');
  assert.equal((await send('/api/admin/dashboard?to=invalid', { ...staff, method: 'GET' })).status, 400);
  const activity = await send('/api/admin/audit', { ...owner, method: 'GET' });
  assert.ok(activity.data.events.some(event => event.action === 'request.completed' && event.actor === 'staff'));
  const logout = await send('/api/admin/logout', owner);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await send('/api/admin/session', { ...owner, method: 'GET' })).status, 401);
  fx.db.prepare('UPDATE sessions SET expires_at=0').run();
  assert.equal((await send('/api/admin/session', { ...staff, method: 'GET' })).status, 401);
});

test('reversible catalog changes, optimistic edits, validated upload and atomic legacy import', async t => {
  const fx = await fixture();
  t.after(() => fx.close());
  const send = client(fx);
  const owner = await signIn(send, 'owner');
  const bytes = await readFile(new URL('../public/assets/soft-cake-logo.webp', import.meta.url));
  const image = 'data:image/webp;base64,' + bytes.toString('base64');
  const created = await send('/api/admin/catalog', { ...owner, data: { ...first, img: image } });
  assert.equal(created.status, 201);
  const { id, img, version } = created.data;
  assert.match(img, /^\/media\/[\da-f]{64}$/);
  const media = await send(img);
  assert.equal(media.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(media.data), bytes);
  const edit = data => send('/api/admin/catalog/' + id, { ...owner, method: 'PUT', data });
  const archived = await edit({ ...first, active: false, version });
  assert.equal(archived.status, 200);
  assert.equal((await edit({ ...first, version })).status, 409);
  assert.equal((await send('/api/catalog')).data.products.some(item => item.id === id), false);
  assert.equal((await edit({ ...first, version: archived.data.version })).status, 200);
  assert.equal((await send('/api/admin/catalog', { ...owner, data: { ...first, img: 'data:image/svg+xml;base64,aaaa' } })).status, 400);
  const upload = products => send('/api/admin/import', { ...owner, data: { products } });
  const legacy = { id: 501, name: 'Legacy Butter Cake', cat: 'cakes', price: 1700, img: image, sale: true };
  assert.equal((await upload([legacy, { id: 1, price: -10 }])).status, 400);
  assert.equal((await send('/api/catalog')).data.products.find(item => item.id === 501).name, 'Butter Cake');
  assert.equal((await upload([legacy])).status, 200);
  const exported = await send('/api/admin/export', { ...owner, method: 'GET' });
  assert.equal(exported.data.find(item => item.id === 501).img, image);
  assert.match(exported.headers.get('content-disposition'), /attachment/);
});

test('bounded login attempts and body size', async t => {
  const fx = await fixture();
  t.after(() => fx.close());
  const send = client(fx);
  for (let index = 0; index < 8; index++) {
    const result = await send('/api/admin/login', { method: 'POST', data: { username: 'owner', password: '' } });
    assert.equal(result.status, 401);
  }
  const throttled = await send('/api/admin/login', { method: 'POST', data: { username: 'owner', password: passwords.owner } });
  assert.equal(throttled.status, 429);
  assert.ok(throttled.headers.get('retry-after'));
  assert.equal((await send('/api/requests', { method: 'POST', data: { extra: 'a'.repeat(20_000) } })).status, 413);
});

test('owners can remove added products without changing historical requests or reusing product IDs', async t => {
  const fx = await fixture();
  t.after(() => fx.close());
  const send = client(fx);
  const owner = await signIn(send, 'owner');
  const staff = await signIn(send, 'staff');
  const add = () => send('/api/admin/catalog', { ...owner, data: first });
  const created = await add();
  assert.equal(created.status, 201);
  const { id, version } = created.data;
  const catalogPath = '/api/admin/catalog/';
  const remove = (productId, options = owner, expectedVersion = version) => send(catalogPath + productId,
    { ...options, method: 'DELETE', data: { version: expectedVersion } });
  const createdRequest = await send('/api/requests', { method: 'POST', data: order({
    expected: 180025, lines: [{ id, qty: 1, grams: 1000 }]
  }) });
  assert.equal(createdRequest.status, 201);
  const searchPath = '/api/admin/requests?search=' + encodeURIComponent(createdRequest.data.reference);

  assert.equal((await remove(id, staff)).status, 403);
  assert.equal((await remove(id, { ...owner, csrf: 'invalid' })).status, 403);
  assert.equal((await remove(id, owner, version + 1)).status, 409);
  assert.equal((await remove(501)).status, 409);
  assert.equal((await remove(id)).status, 200);
  assert.equal((await remove(id)).status, 404);

  assert.ok(!(await send('/api/catalog')).data.products.some(item => item.id === id));
  assert.ok(!(await send('/api/admin/catalog', { ...owner, method: 'GET' })).data.some(item => item.id === id));
  assert.equal((await send('/product-details.html?id=' + id)).status, 404);
  const history = await send(searchPath, { ...owner, method: 'GET' });
  assert.equal(history.status, 200);
  assert.equal(history.data.requests[0].details.lines[0].name, first.name);
  const activity = await send('/api/admin/audit', { ...owner, method: 'GET' });
  assert.ok(activity.data.events.some(event => event.action === 'catalog.removed' && event.subject.includes(first.name)));
  const replacement = await add();
  assert.equal(replacement.status, 201);
  assert.ok(replacement.data.id > id);
});

test('photo migration fills empty slots on restore and preserves existing catalog edits', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'soft-cake-db-'));
  try {
    const fx = await fixture({ filename: join(folder, 'live.sqlite'), operators: false });
    try {
      assert.equal((await client(fx)('/api/requests', { method: 'POST', data: custom() })).status, 201);
      // Re-create the relevant version 1 catalog state before taking the snapshot.
      fx.db.exec(`
        UPDATE products SET image='/assets/102.webp' WHERE id=101;
        UPDATE products SET image='', price_cents=12300 WHERE id=104;
        UPDATE products SET image='', name='Weekend egg roll' WHERE id=201;
        UPDATE products SET image='', active=0 WHERE id=203;
        PRAGMA user_version=1;
      `);
      await backup(fx.db, join(folder, 'backup.sqlite'));
    } finally {
      await fx.close();
    }
    const restored = openDatabase(join(folder, 'backup.sqlite'));
    try {
      assert.equal(restored.prepare('PRAGMA user_version').get().user_version, 3);
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(restored.prepare('SELECT count(*) AS count FROM products').get().count, 18);
      assert.equal(restored.prepare('SELECT count(*) AS count FROM requests').get().count, 1);
      const menuItem = restored.prepare('SELECT image, price_cents, version FROM products WHERE id=?');
      assert.equal(menuItem.get(101).image, '/assets/102.webp');
      assert.deepEqual({ ...menuItem.get(104) }, { image: '/assets/104.webp', price_cents: 12300, version: 2 });
      assert.equal(menuItem.get(201).image, '');
      assert.equal(menuItem.get(203).image, '');
    } finally {
      restored.close();
    }
  } finally {
    assert.equal(dirname(folder), resolve(tmpdir()));
    assert.match(basename(folder), /^soft-cake-db-[A-Za-z0-9]+$/);
    await rm(folder, { recursive: true, force: true });
  }
});
