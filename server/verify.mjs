import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { openDatabase } from './database.mjs';
import { createApp, pages, settings } from './index.mjs';

const project = new URL('../', import.meta.url);
const scripts = ['server/', 'public/', 'tests/', 'api/'].flatMap(folder =>
  readdirSync(new URL(folder, project)).filter(file => /\.(mjs|js)$/.test(file)).map(file => folder + file));
for (const script of scripts) {
  const check = spawnSync(process.execPath, ['--check', script], { stdio: 'inherit' });
  if (check.status !== 0) throw new Error('Syntax check failed for ' + script);
}
for (const page of pages) {
  const html = readFileSync(new URL(page + '.html', project), 'utf8');
  if (!html.includes('<main') || /\son[a-z]+="/i.test(html)) throw new Error('Unexpected markup in ' + page);
  const paths = [...html.matchAll(/(?:href|src)="\/(?!\/)([^"#?]+)(?:[^"]*)"/g)].map(match => match[1]);
  for (const path of paths) {
    if (path.startsWith('api/')) continue;
    if (!existsSync(new URL(path.endsWith('.html') ? path : 'public/' + path, project))) {
      throw new Error(page + ' references missing file ' + path);
    }
  }
}
const database = openDatabase(':memory:');
for (const image of database.prepare("SELECT image FROM products WHERE image LIKE '/assets/%'").all()) {
  if (!existsSync(new URL('public' + image.image, project))) throw new Error('Missing seed asset ' + image.image);
}
createApp(settings(), database);
database.close();
console.log('Production source, local routes, assets, and database initialization verified.');
