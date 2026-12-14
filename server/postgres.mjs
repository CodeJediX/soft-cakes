import pg from 'pg';
import { readFileSync } from 'node:fs';

const day = "to_char(created_at::timestamptz AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD')";
const types = {
  getTypeParser(oid, format) {
    return oid === 20 && (format === 'text' || !format) ? Number : pg.types.getTypeParser(oid, format);
  }
};

function access(client) {
  function query(sql, values) {
    let index = 0;
    return client.query({
      text: sql.replaceAll('instr(', 'strpos(').replace(/\?/g, () => '$' + ++index),
      values,
      types
    });
  }
  return {
    day,
    get: async (sql, ...values) => (await query(sql, values)).rows[0],
    all: async (sql, ...values) => (await query(sql, values)).rows,
    run: (sql, ...values) => query(sql, values)
  };
}

export function postgresAccess(pool) {
  return {
    ...access(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL search_path = soft_cake, pg_catalog');
        // Serialize bakery writes across function instances to preserve the
        // request replay, catalog version check and audit guarantees.
        await client.query('SELECT pg_advisory_xact_lock(588174845, 761117)');
        const result = await work(access(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  };
}

export function bakeryPool(connectionString) {
  if (!connectionString) throw new Error('SOFT_CAKE_DATABASE_URL is required.');
  return new pg.Pool({
    connectionString,
    ssl: {
      ca: readFileSync(new URL('./supabase-root.crt', import.meta.url)),
      rejectUnauthorized: true
    },
    max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8000,
    // Supabase transaction pooling does not preserve connection session state.
    // The hosted role has its own search_path and queries have no prepared names.
    allowExitOnIdle: true
  });
}
