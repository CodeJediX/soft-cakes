import { createHandler, settings } from '../server/index.mjs';
import { bakeryPool, postgresAccess } from '../server/postgres.mjs';

// The application validates the content type and reads request bodies itself.
export const config = { api: { bodyParser: false } };

const pool = bakeryPool(process.env.SOFT_CAKE_DATABASE_URL);
pool.on('error', error => console.error('[soft-cake] Idle database connection', error.code || error.name));
const handler = createHandler(settings({
  ...process.env,
  PUBLIC_ORIGIN: process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL
    ? 'https://' + process.env.VERCEL_URL
    : process.env.PUBLIC_ORIGIN,
  TRUST_PROXY: '1'
}), postgresAccess(pool));

export default function bakery(req, res) {
  return handler(req, res);
}
