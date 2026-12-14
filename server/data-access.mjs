// Queue local operations so an asynchronous transaction keeps exclusive use of
// the SQLite connection. The transaction itself uses the unqueued connection.
export function sqliteAccess(database) {
  const connection = {
    get: (sql, ...values) => database.prepare(sql).get(...values),
    all: (sql, ...values) => database.prepare(sql).all(...values),
    run: (sql, ...values) => database.prepare(sql).run(...values),
    day: "date(created_at, '+330 minutes')"
  };
  let pending = Promise.resolve();
  function enqueue(work) {
    const result = pending.then(work);
    pending = result.catch(() => {});
    return result;
  }
  return {
    day: connection.day,
    get: (...args) => enqueue(() => connection.get(...args)),
    all: (...args) => enqueue(() => connection.all(...args)),
    run: (...args) => enqueue(() => connection.run(...args)),
    transaction: work => enqueue(async () => {
      database.exec('BEGIN IMMEDIATE');
      try {
        const result = await work(connection);
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    })
  };
}

export function saveProduct(db, item) {
  const values = [item.name, Math.round(item.price * 100), item.cat, item.img,
    item.desc, item.tags, Number(item.active), Number(item.sale), Number(item.featured)];
  const fields = 'name, price_cents, category, image, description, tags, active, sale, featured';
  if (item.id === undefined) {
    return db.get('INSERT INTO products (' + fields + ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *', ...values);
  }
  return db.get(`INSERT INTO products (id, ${fields}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, price_cents=excluded.price_cents,
      category=excluded.category, image=excluded.image, description=excluded.description, tags=excluded.tags,
      active=excluded.active, sale=excluded.sale, featured=excluded.featured, version=products.version + 1
    RETURNING *`, item.id, ...values);
}

export function recordAudit(db, actor, action, subject) {
  return db.run('INSERT INTO audit (actor, action, subject, created_at) VALUES (?, ?, ?, ?)',
    actor, action, String(subject), new Date().toISOString());
}
