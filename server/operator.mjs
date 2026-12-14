import { audit, openDatabase, passwordHash, roles, transaction } from './database.mjs';

process.umask(0o077);

const [command, rawUsername, role] = process.argv.slice(2);
const username = rawUsername?.toLowerCase();
const password = process.env.OPERATOR_PASSWORD;
const supported = ['add', 'reset', 'remove', 'list'];

if (!supported.includes(command) || (command !== 'list' && !/^[a-z0-9][a-z0-9._-]{2,59}$/.test(username || ''))
  || (command === 'add' && !roles.includes(role))) {
  console.error('Usage: npm run operator -- add <username> <owner|staff> | reset <username> | remove <username> | list');
  process.exitCode = 1;
} else if (['add', 'reset'].includes(command) && (!password || password.length < 14 || password.length > 128)) {
  console.error('Set OPERATOR_PASSWORD to a unique passphrase of 14 to 128 characters.');
  process.exitCode = 1;
} else {
  const derived = ['add', 'reset'].includes(command) ? await passwordHash(password) : null;
  const db = openDatabase();
  try {
    if (command === 'list') {
      for (const account of db.prepare('SELECT username, role FROM operators ORDER BY username').all()) {
        console.log(account.username + ' (' + account.role + ')');
      }
    } else {
      transaction(db, () => {
        const existing = db.prepare('SELECT role FROM operators WHERE username=?').get(username);
        if (command === 'add') {
          if (existing) throw new Error('That operator already exists.');
          db.prepare('INSERT INTO operators VALUES (?, ?, ?)').run(username, derived, role);
        } else {
          if (!existing) throw new Error('That operator does not exist.');
          if (command === 'remove') {
            const owners = db.prepare("SELECT count(*) AS total FROM operators WHERE role='owner'").get().total;
            if (existing.role === 'owner' && owners <= 1) throw new Error('Create a replacement owner before removing the last owner.');
            db.prepare('DELETE FROM operators WHERE username=?').run(username);
          } else {
            db.prepare('UPDATE operators SET password_hash=? WHERE username=?').run(derived, username);
            db.prepare('DELETE FROM sessions WHERE username=?').run(username);
          }
        }
        audit(db, 'operator-cli', 'operator.' + command, username);
      });
      console.log('Operator change saved.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
