import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const seed = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
export const seedProductIds = new Set(seed.map(item => item.id));
const menuPhotoIds = new Set([101, 104, 201, 202, 203, 204, 301, 302, 303, 401, 403, 501, 503]);
const scrypt = promisify(derive);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const createProducts = `CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT, version INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents > 0),
  category TEXT NOT NULL CHECK(category IN ('cakes','savoury','sweets')),
  image TEXT NOT NULL, description TEXT NOT NULL, tags TEXT NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1)), sale INTEGER NOT NULL CHECK(sale IN (0,1)),
  featured INTEGER NOT NULL CHECK(featured IN (0,1))
) STRICT;`;

export const roles = ['owner', 'staff'];
export const stages = ['new', 'contacted', 'confirmed', 'completed', 'cancelled'];
export const transitions = {
  new: ['contacted', 'confirmed', 'cancelled'],
  contacted: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled'],
  completed: [],
  cancelled: []
};

export function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + (await scrypt(password, salt, 64, scryptOptions)).toString('hex');
}

export async function validPassword(password, stored) {
  const record = stored || '00000000000000000000000000000000:' + '0'.repeat(128);
  const candidate = await passwordHash(password, record.split(':')[0]);
  const matches = timingSafeEqual(Buffer.from(candidate), Buffer.from(record));
  return Boolean(stored && matches);
}

export function databasePath() {
  return resolve(process.env.DATABASE_PATH || 'data/soft-cake.sqlite');
}

export function product(row) {
  return {
    id: row.id, version: row.version, name: row.name, price: row.price_cents / 100, cat: row.category,
    img: row.image, desc: row.description, tags: row.tags, active: Boolean(row.active),
    sale: Boolean(row.sale), featured: Boolean(row.featured)
  };
}

export function putProduct(db, item) {
  return db.prepare(`INSERT INTO products
    (id, name, price_cents, category, image, description, tags, active, sale, featured)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, price_cents=excluded.price_cents,
      category=excluded.category, image=excluded.image, description=excluded.description,
      tags=excluded.tags, active=excluded.active, sale=excluded.sale, featured=excluded.featured,
      version=products.version + 1
    RETURNING *`).get(item.id ?? null, item.name, Math.round(item.price * 100), item.cat, item.img,
    item.desc, item.tags, Number(item.active), Number(item.sale), Number(item.featured));
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function audit(db, actor, action, subject) {
  db.prepare('INSERT INTO audit (actor, action, subject, created_at) VALUES (?, ?, ?, ?)')
    .run(actor, action, String(subject), new Date().toISOString());
}

export function openDatabase(filename = databasePath()) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  transaction(db, () => {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === 3) return;
    if (version === 1) {
      const attachPhoto = db.prepare(`UPDATE products SET image=?, version=version+1
        WHERE id=? AND name=? AND category=? AND active=1 AND image=''`);
      for (const item of seed) {
        if (menuPhotoIds.has(item.id) && item.img) attachPhoto.run(item.img, item.id, item.name, item.cat);
      }
    }
    if (version === 1 || version === 2) {
      // Preserve existing product IDs and prevent removed IDs from being assigned to new products.
      db.exec(`ALTER TABLE products RENAME TO previous_products;
        ${createProducts}
        INSERT INTO products SELECT * FROM previous_products;
        DROP TABLE previous_products;
        PRAGMA user_version=3;`);
      return;
    }
    if (version !== 0) throw new Error('Unsupported database schema version.');
    db.exec(`
      ${createProducts}
      CREATE TABLE media (id TEXT PRIMARY KEY, type TEXT NOT NULL, bytes BLOB NOT NULL) STRICT;
      CREATE TABLE operators (
        username TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('owner','staff'))
      ) STRICT;
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES operators(username) ON DELETE CASCADE,
        csrf TEXT NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX sessions_expiry ON sessions(expires_at);
      CREATE TABLE requests (
        reference TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, payload_hash TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('order','custom')),
        status TEXT NOT NULL CHECK(status IN ('new','contacted','confirmed','completed','cancelled')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, needed_date TEXT NOT NULL,
        name TEXT NOT NULL, phone TEXT NOT NULL, details TEXT NOT NULL, total_cents INTEGER
      ) STRICT;
      CREATE INDEX requests_created ON requests(created_at DESC);
      CREATE INDEX requests_local_date ON requests(date(created_at, '+330 minutes'));
      CREATE INDEX requests_status_created ON requests(status, created_at DESC);
      CREATE TABLE audit (
        id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
      PRAGMA user_version=3;
    `);
    for (const item of seed) putProduct(db, item);
  });
  return db;
}
