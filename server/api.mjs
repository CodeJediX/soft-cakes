import { lineKey, unitCents } from '../public/pricing.js';
import { randomBytes } from 'node:crypto';
import { hash, product, validPassword, transitions, stages, seedProductIds } from './database.mjs';
import { saveProduct, recordAudit } from './data-access.mjs';
import { HttpError, choice, cleanProduct, field, integer, requestData, today, validDate } from './validation.mjs';

const sessionSeconds = 8 * 60 * 60;
const sessionName = '__Host-softcake';
const localSessionName = 'softcake_local';
const requestKey = /^[A-Za-z0-9_-]{24,80}$/;

function cookie(req, config) {
  const key = config.secure ? sessionName : localSessionName;
  return (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(key + '='))?.slice(key.length + 1) || '';
}

function setSession(res, config, value, age) {
  const key = config.secure ? sessionName : localSessionName;
  res.setHeader('Set-Cookie', key + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age
    + (config.secure ? '; Secure' : ''));
}

function throttle(limit, windowMs) {
  const counters = new Map();
  let sweep = 0;
  return (key) => {
    const now = Date.now();
    if (now >= sweep) {
      for (const [id, counter] of counters) if (counter.until <= now) counters.delete(id);
      sweep = now + 60_000;
    }
    const old = counters.get(key);
    if (old?.until > now) {
      if (old.count >= limit) throw new HttpError(429, 'Too many attempts. Please wait and try again.');
      old.count += 1;
    } else {
      if (counters.size >= 10_000 && !old) throw new HttpError(429, 'Please wait and try again.');
      counters.set(key, { count: 1, until: now + windowMs });
    }
  };
}

export async function readJSON(req, max = 16_384) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, 'Send JSON with the application/json content type.');
  }
  if (Number(req.headers['content-length']) > max) throw new HttpError(413, 'This submission is too large.');
  const chunks = [];
  let size = 0;
  let oversized = false;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > max) {
      oversized = true;
      break;
    }
    chunks.push(chunk);
  }
  if (oversized) throw new HttpError(413, 'This submission is too large.');
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new HttpError(400, 'The submission is not valid JSON.');
  }
}

async function getSession(req, db, config) {
  const token = cookie(req, config);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return db.get(`SELECT sessions.*, operators.role FROM sessions JOIN operators USING(username)
    WHERE token_hash=? AND expires_at > ?`, hash(token), Date.now());
}

function safeSession(session) {
  return { username: session.username, role: session.role, csrf: session.csrf };
}

function requireOrigin(req, origin) {
  if (req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'Open the bakery website directly and try again.');
  }
}

async function quoteOrder(db, details, configuration) {
  const ids = [...new Set(details.lines.map(line => line.id))];
  const menu = await db.all('SELECT * FROM products WHERE active=1 AND id IN (' + ids.map(() => '?').join(',') + ')', ...ids);
  const products = new Map(menu.map(row => [row.id, row]));
  const seen = new Set();
  const lines = details.lines.map(line => {
    const item = products.get(line.id);
    if (!item) throw new HttpError(409, 'A product is no longer available. Refresh your bag.');
    if ((item.category === 'cakes' && line.grams < 50) || (item.category !== 'cakes' && line.grams !== 0)) {
      throw new HttpError(400, 'Choose a valid size for each product.');
    }
    if (!line.grams && (line.message || line.decoration)) throw new HttpError(400, 'Choose a cake for personalisation.');
    const key = lineKey(line);
    if (seen.has(key)) throw new HttpError(400, 'Combine items with the same size.');
    seen.add(key);
    const unit = unitCents(item.price_cents, line.grams);
    return { ...line, name: item.name, unit, amount: unit * line.qty };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const delivery = details.fulfillment === 'delivery' ? configuration.delivery : 0;
  const total = subtotal + delivery;
  if (total !== details.expected) throw new HttpError(409, 'Prices have changed. Refresh your bag and review the new estimate.');
  return { ...details, lines, subtotal, delivery, total };
}

const formatMoney = cents => 'LKR ' + (cents / 100).toLocaleString('en-LK', { maximumFractionDigits: 2 });

function handoff(row, config) {
  const details = JSON.parse(row.details);
  const order = row.kind === 'order';
  const lines = ['*Soft Cake by Gangani*', order ? '*Order request*' : '*Custom cake quotation request*',
    'Reference: ' + row.reference, '', order ? '*Order details*' : '*Cake design*'];
  function add(label, value) {
    if (value) lines.push(label + ': ' + value);
  }
  if (order) {
    details.lines.forEach((line, index) => {
      lines.push((index + 1) + '. ' + line.name);
      if (line.grams) add('Weight each', line.grams / 1000 + ' kg');
      add('Cake message', line.message);
      add('Decoration request', line.decoration);
      lines.push(line.qty + ' × ' + formatMoney(line.unit) + ' = ' + formatMoney(line.amount));
    });
    lines.push('', '*Bill summary*', 'Subtotal: ' + formatMoney(details.subtotal));
    if (details.fulfillment === 'delivery') add('Delivery estimate', formatMoney(details.delivery));
    add('Estimated total', formatMoney(details.total));
    if (details.lines.some(line => line.message || line.decoration)) lines.push('Personalisation charges to be confirmed separately.');
  } else {
    add('Occasion', details.occasion);
    add('Theme', details.theme);
    add('Colours', details.colors);
    add('Flavour', details.flavor);
    add('Weight', details.weight + ' kg');
    add('Budget (LKR)', details.budget);
    add('Inscription', details.wording);
    add('Extras', details.addons.join(', '));
  }
  lines.push('', '*Customer details*');
  add('Name', row.name);
  add('Phone', row.phone);
  add('Date needed', row.needed_date);
  add('Preferred time', details.time);
  if (details.fulfillment) add('Method', details.fulfillment === 'delivery' ? 'Delivery' : 'Pickup');
  add('Address', details.address);
  add('Instructions', details.notes);
  lines.push('', 'Please confirm availability, final price and payment arrangements. Thank you!');
  const summary = lines.join('\n').toWellFormed();
  const chat = 'https://wa.me/' + config.whatsapp;
  const draft = chat + '?text=' + encodeURIComponent(summary);
  const copyRequired = draft.length > 1900;
  return { reference: row.reference, summary, copyRequired, total: row.total_cents,
    whatsapp: copyRequired ? chat : draft };
}

async function dashboard(db, from, to) {
  const conditions = db.day + ' BETWEEN ? AND ?';
  const groups = await db.all(`SELECT status, count(*) AS count FROM requests WHERE ${conditions} GROUP BY status`, from, to);
  const days = await db.all(`SELECT ${db.day} AS day, kind, count(*) AS count
    FROM requests WHERE ${conditions} GROUP BY day, kind ORDER BY day`, from, to);
  const duration = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const prevStart = new Date(Date.parse(from) - duration * 86400000).toISOString().slice(0, 10);
  const prevEnd = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  return {
    from, to, groups, days, previous: (await db.get(`SELECT count(*) AS total FROM requests WHERE ${conditions}`, prevStart, prevEnd)).total,
    products: (await db.get('SELECT count(*) AS total FROM products WHERE active=1')).total
  };
}

function requestFilters(url, db) {
  const query = url.searchParams;
  const end = query.get('to') ?? today();
  if (!validDate(end)) throw new HttpError(400, 'Choose a valid end date.');
  const start = query.get('from') ?? new Date(Date.parse(end) - 29 * 86400000).toISOString().slice(0, 10);
  if (!validDate(start) || !validDate(end) || start > end || Date.parse(end) - Date.parse(start) > 365 * 86400000) {
    throw new HttpError(400, 'Choose a valid date range of up to 366 days.');
  }
  const status = choice(query.get('status') || 'all', ['all', ...stages], 'request status');
  const kind = choice(query.get('kind') || 'all', ['all', 'order', 'custom'], 'request type');
  const search = field(query.get('search') ?? '', 0, 100, 'Search');
  const oldest = choice(query.get('sort') || 'newest', ['newest', 'oldest'], 'sort order') === 'oldest';
  const page = integer(Number(query.get('page') || 1), 1, 1_000_000, 'Page');
  const conditions = [db.day + ' BETWEEN ? AND ?'];
  const args = [start, end];
  if (status !== 'all') { conditions.push('status=?'); args.push(status); }
  if (kind !== 'all') { conditions.push('kind=?'); args.push(kind); }
  if (search) {
    conditions.push('(instr(lower(reference), lower(?)) > 0 OR instr(lower(name), lower(?)) > 0)');
    args.push(search, search);
  }
  const direction = oldest ? 'ASC' : 'DESC';
  return { start, end, clause: 'WHERE ' + conditions.join(' AND '), args,
    order: ' ORDER BY created_at ' + direction + ', reference ' + direction, page };
}

function publicRequest(row) {
  const { idempotency_key, payload_hash, details, ...visible } = row;
  return { ...visible, details: JSON.parse(details) };
}

async function exportProduct(db, row) {
  const item = product(row);
  if (item.img.startsWith('/media/')) {
    const picture = await db.get('SELECT type, bytes FROM media WHERE id=?', item.img.slice(7));
    item.img = 'data:' + picture.type + ';base64,' + Buffer.from(picture.bytes).toString('base64');
  }
  return item;
}

export function createAPI(db, config) {
  const loginLimit = throttle(8, 15 * 60_000);
  const accountLimit = throttle(15, 15 * 60_000);
  const requestLimit = throttle(15, 10 * 60_000);
  let pendingPasswords = 0;

  return async (req, res, url, json) => {
    const { pathname: path } = url;
    const method = req.method;
    if (method !== 'GET') requireOrigin(req, url.origin);
    const ip = config.trustProxy ? (req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()
      || req.socket.remoteAddress : req.socket.remoteAddress;

    if (method === 'GET' && path === '/api/catalog') {
      const products = (await db.all('SELECT * FROM products WHERE active=1 ORDER BY id')).map(product);
      return json(200, { products, delivery: config.delivery, whatsapp: config.whatsapp, today: today() });
    }
    if (method === 'GET' && path === '/api/health') {
      await db.get('SELECT id FROM products LIMIT 1');
      return json(200, { status: 'ok' });
    }
    if (method === 'POST' && path === '/api/requests') {
      const body = await readJSON(req);
      const previous = typeof body.key === 'string' && requestKey.test(body.key)
        ? await db.get('SELECT * FROM requests WHERE idempotency_key=?', body.key) : null;
      if (!previous) requestLimit(ip);
      const submission = requestData(body, Boolean(previous));
      const fingerprint = hash(JSON.stringify(submission));
      if (previous) {
        if (previous.payload_hash !== fingerprint) throw new HttpError(409, 'This reference belongs to a different request.');
        return json(200, handoff(previous, config));
      }
      const { row, created } = await db.transaction(async tx => {
        const replay = await tx.get('SELECT * FROM requests WHERE idempotency_key=?', submission.key);
        if (replay) {
          if (replay.payload_hash !== fingerprint) throw new HttpError(409, 'This reference belongs to a different request.');
          return { row: replay, created: false };
        }
        const details = submission.kind === 'order' ? await quoteOrder(tx, submission.details, config) : submission.details;
        const reference = 'SC-' + randomBytes(6).toString('hex').toUpperCase();
        const now = new Date().toISOString();
        const saved = await tx.get(`INSERT INTO requests (reference, idempotency_key, payload_hash, kind, status, created_at,
          updated_at, needed_date, name, phone, details, total_cents) VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?)
          RETURNING *`, reference, submission.key, fingerprint, submission.kind, now, now, submission.date,
          submission.name, submission.phone, JSON.stringify(details), details.total ?? null);
        return { row: saved, created: true };
      });
      return json(created ? 201 : 200, handoff(row, config));
    }

    if (!path.startsWith('/api/admin/')) throw new HttpError(404, 'This endpoint does not exist.');
    if (method === 'POST' && path === '/api/admin/login') {
      loginLimit(ip);
      const body = await readJSON(req);
      const username = field(body.username, 1, 60, 'Username').toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || password.length > 128) throw new HttpError(401, 'Username or password is incorrect.');
      accountLimit(username);
      if (pendingPasswords >= 4) throw new HttpError(429, 'Please wait and try signing in again.');
      let operator;
      pendingPasswords += 1;
      try {
        operator = await db.get('SELECT * FROM operators WHERE username=?', username);
        if (!await validPassword(password, operator?.password_hash)) {
          throw new HttpError(401, 'Username or password is incorrect.');
        }
      } finally {
        pendingPasswords -= 1;
      }
      const token = randomBytes(32).toString('hex');
      const csrf = randomBytes(24).toString('hex');
      const current = await db.transaction(async tx => {
        const account = await tx.get('SELECT * FROM operators WHERE username=?', username);
        if (account?.password_hash !== operator.password_hash) throw new HttpError(401, 'Sign in again.');
        await tx.run('DELETE FROM sessions WHERE expires_at <= ? OR token_hash=?', Date.now(), hash(cookie(req, config)));
        await tx.run('INSERT INTO sessions VALUES (?, ?, ?, ?)', hash(token), username, csrf, Date.now() + sessionSeconds * 1000);
        await recordAudit(tx, username, 'session.login', username);
        return account;
      });
      setSession(res, config, token, sessionSeconds);
      return json(200, safeSession({ username, role: current.role, csrf }));
    }

    const session = await getSession(req, db, config);
    if (!session) throw new HttpError(401, 'Sign in to continue.');
    if (method !== 'GET' && req.headers['x-csrf-token'] !== session.csrf) {
      throw new HttpError(403, 'Refresh the dashboard and try again.');
    }
    if (method === 'GET' && path === '/api/admin/session') return json(200, safeSession(session));
    if (method === 'POST' && path === '/api/admin/logout') {
      await db.run('DELETE FROM sessions WHERE token_hash=?', session.token_hash);
      setSession(res, config, '', 0);
      return json(200, { ok: true });
    }
    if (method === 'GET' && path === '/api/admin/dashboard') {
      const { start, end } = requestFilters(url, db);
      return json(200, await dashboard(db, start, end));
    }
    if (method === 'GET' && path === '/api/admin/requests') {
      const { clause, args, order, page } = requestFilters(url, db);
      const total = (await db.get('SELECT count(*) AS count FROM requests ' + clause, ...args)).count;
      const rows = await db.all('SELECT * FROM requests ' + clause + order + ' LIMIT 15 OFFSET ?', ...args, (page - 1) * 15);
      return json(200, { requests: rows.map(publicRequest), total, page });
    }
    const requestMatch = /^\/api\/admin\/requests\/(SC-[0-9A-F]{12})$/.exec(path);
    if (requestMatch && method === 'PATCH') {
      const body = await readJSON(req);
      const reference = requestMatch[1];
      const next = choice(body.status, stages, 'status');
      const current = choice(body.current, stages, 'current status');
      const row = await db.transaction(async tx => {
        const record = await tx.get('SELECT * FROM requests WHERE reference=?', reference);
        if (!record) throw new HttpError(404, 'Request not found.');
        if (record.status !== current || !transitions[current].includes(next)) {
          throw new HttpError(409, 'This status change is unavailable. Refresh and review the current status.');
        }
        const changed = await tx.get('UPDATE requests SET status=?, updated_at=? WHERE reference=? RETURNING *', next, new Date().toISOString(), reference);
        await recordAudit(tx, session.username, 'request.' + next, reference);
        return changed;
      });
      return json(200, publicRequest(row));
    }

    if (method === 'GET' && path === '/api/admin/catalog') {
      const items = (await db.all('SELECT * FROM products ORDER BY id')).map(row => ({
        ...product(row), removable: !seedProductIds.has(row.id)
      }));
      return json(200, items);
    }
    if (session.role !== 'owner') throw new HttpError(403, 'This action requires an owner account.');
    if (method === 'GET' && path === '/api/admin/audit') {
      const page = integer(Number(url.searchParams.get('page') || 1), 1, 1_000_000, 'Page');
      const events = await db.all('SELECT * FROM audit ORDER BY id DESC LIMIT 25 OFFSET ?', (page - 1) * 25);
      return json(200, { events, total: (await db.get('SELECT count(*) AS total FROM audit')).total });
    }
    if (method === 'GET' && path === '/api/admin/export') {
      res.setHeader('Content-Disposition', 'attachment; filename="soft-cake-catalog.json"');
      const rows = await db.all('SELECT * FROM products ORDER BY id');
      return json(200, await Promise.all(rows.map(row => exportProduct(db, row))));
    }
    if (method === 'POST' && path === '/api/admin/import') {
      const { products } = await readJSON(req, 12_000_000);
      if (!Array.isArray(products) || products.length < 1 || products.length > 250) throw new HttpError(400, 'Import 1 to 250 products.');
      const ids = new Set();
      await db.transaction(async tx => {
        for (const item of products) {
          const id = integer(item?.id, 1, Number.MAX_SAFE_INTEGER - 100_000, 'Product ID');
          if (ids.has(id)) throw new HttpError(400, 'The file contains duplicate product IDs.');
          ids.add(id);
          const old = await tx.get('SELECT * FROM products WHERE id=?', id);
          await saveProduct(tx, await cleanProduct(tx, item, id, old && product(old)));
        }
        await recordAudit(tx, session.username, 'catalog.import', ids.size + ' products');
      });
      return json(200, { count: ids.size });
    }
    const catalogMatch = /^\/api\/admin\/catalog\/([\d]{1,16})$/.exec(path);
    if (catalogMatch && method === 'DELETE') {
      const id = integer(Number(catalogMatch[1]), 1, Number.MAX_SAFE_INTEGER, 'Product ID');
      if (seedProductIds.has(id)) throw new HttpError(409, 'Unpublish this original menu item to remove it from the storefront.');
      const body = await readJSON(req);
      const version = integer(body.version, 1, Number.MAX_SAFE_INTEGER, 'Product version');
      await db.transaction(async tx => {
        const row = await tx.get('SELECT name, version FROM products WHERE id=?', id);
        if (!row) throw new HttpError(404, 'Product not found.');
        if (row.version !== version) throw new HttpError(409, 'This product has changed. Review it before removing it.');
        await tx.run('DELETE FROM products WHERE id=?', id);
        await recordAudit(tx, session.username, 'catalog.removed', `${id} · ${row.name}`);
      });
      return json(200, { ok: true });
    }
    if ((catalogMatch && method === 'PUT') || (path === '/api/admin/catalog' && method === 'POST')) {
      const body = await readJSON(req, 600_000);
      const id = catalogMatch ? integer(Number(catalogMatch[1]), 1, Number.MAX_SAFE_INTEGER, 'Product ID') : undefined;
      const changed = await db.transaction(async tx => {
        const old = id ? await tx.get('SELECT * FROM products WHERE id=?', id) : null;
        if (id && !old) throw new HttpError(404, 'Product not found.');
        if (old && old.version !== body.version) throw new HttpError(409, 'This product has changed. Reopen it before saving.');
        const row = await saveProduct(tx, await cleanProduct(tx, body, id, old && product(old)));
        await recordAudit(tx, session.username, id ? 'catalog.updated' : 'catalog.created', row.id);
        return product(row);
      });
      return json(id ? 200 : 201, changed);
    }
    throw new HttpError(404, 'This endpoint does not exist.');
  };
}

