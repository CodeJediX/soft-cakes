import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';
import { openDatabase, databasePath, hash } from './database.mjs';
import { createAPI } from './api.mjs';
import { HttpError } from './validation.mjs';
import { sqliteAccess } from './data-access.mjs';

export const pages = ['index', 'shop', 'product-details', 'cart', 'wishlist', 'custom-cake', 'login', 'admin', 'privacy', '404'];
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const policy = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' https://images.unsplash.com blob:",
  "font-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
  "worker-src 'none'"
].join('; ');
const defaultPolicy = policy + "; frame-src 'none'";
const mapPolicy = policy + '; frame-src https://www.google.com/maps/embed';

export function settings(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a valid port number.');
  const host = env.HOST || '127.0.0.1';
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://' + host + ':' + port);
  if ((production && (!env.PUBLIC_ORIGIN || origin.protocol !== 'https:'))
      || !['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/') {
    throw new Error('PUBLIC_ORIGIN must be a canonical HTTPS origin in production.');
  }
  const adminOrigin = env.ADMIN_ORIGIN ? new URL(env.ADMIN_ORIGIN) : null;
  if (adminOrigin && (adminOrigin.protocol !== origin.protocol || adminOrigin.host === origin.host
      || adminOrigin.href !== adminOrigin.origin + '/')) {
    throw new Error('ADMIN_ORIGIN must be a distinct canonical origin using the same protocol as PUBLIC_ORIGIN.');
  }
  const delivery = Number(env.DELIVERY_FEE_LKR ?? 350);
  const whatsapp = env.BAKERY_WHATSAPP || '94704287604';
  if (!Number.isInteger(delivery) || delivery < 0 || delivery > 10_000 || !/^[1-9][\d]{7,14}$/.test(whatsapp)) {
    throw new Error('Check DELIVERY_FEE_LKR and BAKERY_WHATSAPP.');
  }
  return { port, host, origin: origin.origin, adminOrigin: adminOrigin?.origin, secure: origin.protocol === 'https:', trustProxy: env.TRUST_PROXY === '1',
    delivery: delivery * 100, whatsapp };
}

function pageMetadata(html, origin, path, product) {
  const url = origin + path;
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const title = product ? product.name + ' | Soft Cake' : html.match(/<title>(.*?)<\/title>/)?.[1];
  const description = product?.description || html.match(/<meta name="description" content="([^"]+)"/)?.[1] || title;
  const image = new URL(product?.image || '/assets/luxe-hero.webp', origin).href;
  const metadata = [
    '<link rel="canonical" href="' + escape(url) + '">',
    ...Object.entries({ title, description, image, url, type: product ? 'product' : 'website' })
      .map(([key, value]) => '<meta property="og:' + key + '" content="' + escape(value) + '">')
  ];
  let entity;
  if (path === '/') {
    entity = { '@type': 'Bakery', name: 'Soft Cake by Gangani', url, image,
      address: { '@type': 'PostalAddress', streetAddress: 'No 65/1, Kumudumawatha, Nampamunuwa',
        addressLocality: 'Piliyandala', addressCountry: 'LK' } };
  }
  if (product) {
    html = html.replace(/<title>.*?<\/title>/, () => '<title>' + escape(title) + '</title>')
      .replace(/<meta name="description" content="[^"]*">/, () => '<meta name="description" content="' + escape(description) + '">');
    entity = { '@type': 'Product', name: product.name, description, image, url,
      offers: { '@type': 'Offer', url, priceCurrency: 'LKR', price: product.price_cents / 100,
        ...(product.category === 'cakes' && { priceSpecification: { '@type': 'UnitPriceSpecification',
          priceCurrency: 'LKR', price: product.price_cents / 100, unitCode: 'KGM' } }) } };
  }
  if (entity) {
    const json = JSON.stringify({ '@context': 'https://schema.org', ...entity }).replaceAll('<', '\\u003c');
    metadata.push('<script type="application/ld+json">' + json + '</script>');
  }
  return html.replace('</head>', () => metadata.join('\n  ') + '\n</head>');
}

function staticFiles(config) {
  const project = new URL('../', import.meta.url);
  const files = new Map();
  function add(route, bytes) {
    const representation = source => ({ bytes: source, etag: '"' + hash(source) + '"' });
    const type = mime[extname(route)];
    const variants = type.startsWith('text/') && bytes.length >= 1024
      ? { br: representation(brotliCompressSync(bytes, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } })),
        gzip: representation(gzipSync(bytes)) }
      : null;
    files.set(route, { ...representation(bytes), type, variants });
  }
  for (const folder of ['', 'assets/']) {
    const directory = new URL('public/' + folder, project);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !mime[extname(entry.name)]) continue;
      add('/' + folder + entry.name, readFileSync(new URL(entry.name, directory)));
    }
  }
  // A new HTML response must bypass any older cached stylesheet or entry script.
  for (const name of pages) {
    const html = readFileSync(new URL(name + '.html', project), 'utf8');
    const versioned = html.replace(/\b(href|src)="(\/[\w./-]+\.(?:css|js))"/g, (attribute, key, route) => {
      const file = files.get(route);
      return file ? key + '="' + route + '?v=' + file.etag.slice(1, 17) + '"' : attribute;
    });
    const htmlWithLinks = !config.adminOrigin ? versioned : name === 'admin'
      ? versioned.replace(/href="\/"/g, `href="${config.origin}/"`)
      : versioned.replace(/href="\/admin\.html"/g, `href="${config.adminOrigin}/"`);
    const path = name === 'index' ? '/' : '/' + name + '.html';
    const content = htmlWithLinks.replace('https://wa.me/94704287604', 'https://wa.me/' + config.whatsapp);
    const output = ['index', 'shop', 'custom-cake', 'privacy'].includes(name)
      ? pageMetadata(content, config.origin, path) : content;
    add('/' + name + '.html', Buffer.from(output));
  }
  files.set('/', files.get('/index.html'));
  return files;
}

function bodyEncoding(header) {
  const weights = new Map();
  for (const token of (header || '').split(',')) {
    const [name, weight] = token.trim().toLowerCase().split(/\s*;\s*/);
    const value = weight === undefined ? 1 : (/^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(weight)?.[1] || 0);
    weights.set(name, Number(value));
  }
  const quality = name => weights.get(name) ?? weights.get('*') ?? 0;
  const br = quality('br');
  const gzip = quality('gzip');
  return br > 0 && br >= gzip ? 'br' : gzip > 0 ? 'gzip' : '';
}

function headers(res, secure) {
  res.setHeader('Content-Security-Policy', defaultPolicy);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Frame-Options', 'DENY');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

export function createApp(config, db = openDatabase()) {
  return createServer({ requestTimeout: 30_000, headersTimeout: 12_000, maxHeaderSize: 8192 },
    createHandler(config, sqliteAccess(db)));
}

export function createHandler(config, db) {
  const files = staticFiles(config);
  const api = createAPI(db, config);
  const adminHost = config.adminOrigin && new URL(config.adminOrigin).host;
  const publicHost = adminHost && new URL(config.origin).host;
  const adminAssets = new Set(['/admin.css', '/admin.js', '/shared.js', '/site.css']);

  return async (req, res) => {
    headers(res, config.secure);
    res.setHeader('Cache-Control', 'no-store');
    const json = (status, result) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (status === 429) res.setHeader('Retry-After', '900');
      if (status === 413) res.setHeader('Connection', 'close');
      res.end(JSON.stringify(result));
    };

    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//')) throw new HttpError(400, 'Invalid request target.');
      const host = req.headers.host?.toLowerCase();
      const isAdminHost = Boolean(adminHost && host === adminHost);
      const origin = isAdminHost ? config.adminOrigin : config.origin;
      const url = new URL(req.url, origin);
      if (url.origin !== origin) throw new HttpError(400, 'Invalid request target.');
      const path = isAdminHost && url.pathname === '/' ? '/admin.html' : url.pathname;
      const adminAPI = path.startsWith('/api/admin/');
      if (adminHost && path !== '/api/health') {
        if (host !== publicHost && !isAdminHost) throw new HttpError(404, 'This address does not exist.');
        const adminOnly = path === '/admin.html' || path === '/admin.js' || path === '/admin.css' || adminAPI;
        if ((!isAdminHost && adminOnly) || (isAdminHost && !adminOnly && !adminAssets.has(path)
          && !path.startsWith('/assets/') && !path.startsWith('/media/'))) {
          throw new HttpError(404, 'This page does not exist.');
        }
      }
      if (path === '/' || path === '/index.html') {
        res.setHeader('Content-Security-Policy', mapPolicy);
      }
      if (path.startsWith('/api/')) return await api(req, res, url, json);
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return json(405, { error: 'Method not allowed.' });
      }
      if (url.pathname === '/sitemap.xml') {
        const paths = ['/', '/shop.html', '/custom-cake.html',
          ...(await db.all('SELECT id FROM products WHERE active=1 ORDER BY id'))
            .map(item => '/product-details.html?id=' + item.id)];
        const xml = '<?xml version="1.0" encoding="UTF-8"?>'
          + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
          + paths.map(path => '<url><loc>' + config.origin + path + '</loc></url>').join('') + '</urlset>';
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.setHeader('Content-Length', Buffer.byteLength(xml));
        return res.end(req.method === 'HEAD' ? undefined : xml);
      }
      const mediaMatch = /^\/media\/([a-f0-9]{64})$/.exec(url.pathname);
      const media = mediaMatch && await db.get('SELECT type, bytes FROM media WHERE id=?', mediaMatch[1]);
      const entry = files.get(path) || (media && { ...media, etag: '"' + mediaMatch[1] + '"' });
      let page = entry || files.get('/404.html');
      const itemId = url.pathname === '/product-details.html' ? Number(url.searchParams.get('id')) : null;
      const product = Number.isSafeInteger(itemId) && itemId > 0
        ? await db.get('SELECT * FROM products WHERE id=? AND active=1', itemId) : null;
      const missingProduct = itemId !== null && !product;
      if (product) {
        const bytes = Buffer.from(pageMetadata(page.bytes.toString(), config.origin, path + '?id=' + itemId, product));
        page = { type: page.type, bytes, etag: '"' + hash(bytes) + '"' };
      }
      const isHtml = page.type.startsWith('text/html');
      const isCode = /\.(css|js)$/.test(url.pathname);
      let representation = page;
      res.setHeader('Content-Type', page.type);
      if (page.variants) {
        res.setHeader('Vary', 'Accept-Encoding');
        const encoding = bodyEncoding(req.headers['accept-encoding']);
        if (encoding) {
          res.setHeader('Content-Encoding', encoding);
          representation = page.variants[encoding];
        }
      }
      if (entry && url.pathname !== '/404.html' && !missingProduct) {
        res.setHeader('Cache-Control', media ? 'public, max-age=31536000, immutable'
          : isHtml || isCode ? 'no-cache' : 'public, max-age=86400');
        res.setHeader('ETag', representation.etag);
        if (req.headers['if-none-match'] === representation.etag) {
          res.statusCode = 304;
          return res.end();
        }
      } else {
        res.statusCode = 404;
      }
      res.setHeader('Content-Length', representation.bytes.length);
      res.end(req.method === 'HEAD' ? undefined : representation.bytes);
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      console.error('[soft-cake] Request failed', { method: req.method, code: error.code || error.name });
      if (!res.headersSent) return json(500, { error: 'Something went wrong. Please try again.' });
      res.end();
    }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.umask(0o077);
  const config = settings();
  const db = openDatabase(databasePath());
  const server = createApp(config, db);
  server.listen(config.port, config.host, () => console.log('Soft Cake listening at ' + config.origin));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
  }
}
