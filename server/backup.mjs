import { openDatabase, databasePath } from './database.mjs';
import { backup } from 'node:sqlite';
import { existsSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

process.umask(0o077);

const source = databasePath();
const output = process.argv[2] && resolve(process.argv[2]);
if (!output || !existsSync(source)) {
  console.error('Supply a new backup filename, with an existing source database.');
  process.exitCode = 1;
} else {
  let reserved = false;
  let database;
  try {
    closeSync(openSync(output, 'wx', 0o600));
    reserved = true;
    database = openDatabase(source);
    await backup(database, output);
    console.log('SQLite backup written to ' + output);
  } catch (error) {
    if (reserved) unlinkSync(output);
    console.error(error.code === 'EEXIST' ? 'That backup file already exists.' : 'Backup failed.');
    process.exitCode = 1;
  } finally {
    database?.close();
  }
}
