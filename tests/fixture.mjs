import { once } from 'node:events';
import { createApp, settings } from '../server/index.mjs';
import { openDatabase, passwordHash } from '../server/database.mjs';

export const passwords = { owner: 'test-owner-passphrase-only', staff: 'test-staff-passphrase-only' };

export async function fixture({ filename = ':memory:', operators = true } = {}) {
  const db = openDatabase(filename);
  if (operators) {
    const insert = db.prepare('INSERT INTO operators VALUES (?, ?, ?)');
    const entries = Object.entries(passwords);
    const hashes = await Promise.all(entries.map(([, password]) => passwordHash(password)));
    entries.forEach(([role], index) => insert.run(role, hashes[index], role));
  }
  const config = settings({ PORT: '0' });
  const server = createApp(config, db);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  config.origin = 'http://127.0.0.1:' + server.address().port;
  return {
    db, config, origin: config.origin,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      db.close();
    }
  };
}
