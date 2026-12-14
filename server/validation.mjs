import { hash } from './database.mjs';
import { existsSync } from 'node:fs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const categories = ['cakes', 'savoury', 'sweets'];
export const flavors = ['Butter Cake', 'Chocolate Cake', 'Red Velvet', 'Coffee Cake', 'Fruit Cake', 'Ribbon Cake'];
export const addons = ['Cupcakes / Cookies', 'Candles', 'Cake Topper', 'Message Card'];
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const mobile = /^\+?[\d ()-]{8,22}$/;

export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());
}

export function validDate(value) {
  return typeof value === 'string' && isoDate.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

export function integer(value, low, high, label) {
  if (!Number.isSafeInteger(value) || value < low || value > high) {
    throw new HttpError(400, label + ' is outside the allowed range.');
  }
  return value;
}

export function field(value, min, max, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((value !== undefined && typeof value !== 'string') || text.length < min || text.length > max
      || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(text)) {
    throw new HttpError(400, label + ' is invalid.');
  }
  return text;
}

export function choice(value, options, label) {
  if (!options.includes(value)) throw new HttpError(400, 'Choose a valid ' + label + '.');
  return value;
}

async function image(db, value) {
  if (value === '') return '';
  if (/^\/assets\/\d+\.webp$/.test(value) && existsSync(new URL('../public' + value, import.meta.url))) return value;
  if (/^\/media\/[a-f0-9]{64}$/.test(value)
      && await db.get('SELECT 1 FROM media WHERE id=?', value.slice(7))) return value;
  if (/^https:\/\/images\.unsplash\.com\/photo-[\w-]+(?:\?[^\s#]*)?$/.test(value) && value.length <= 600) return value;
  const data = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!data) throw new HttpError(400, 'Use a JPEG, PNG or WebP upload, or a supported Unsplash image URL.');
  const [, type, encoded] = data;
  const bytes = Buffer.from(encoded, 'base64');
  const signatures = {
    'image/jpeg': bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  };
  if (bytes.length < 16 || bytes.length > 400_000 || !signatures[type] || bytes.toString('base64') !== encoded) {
    throw new HttpError(400, 'The image is invalid or larger than 400 KB.');
  }
  const id = hash(bytes);
  await db.run('INSERT INTO media (id, type, bytes) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', id, type, bytes);
  return '/media/' + id;
}

export async function cleanProduct(db, data, id, previous) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Invalid product.');
  const price = data.price;
  if (typeof price !== 'number' || price < 0.01 || price > 1_000_000
      || Math.abs(price * 100 - Math.round(price * 100)) > 0.000001) {
    throw new HttpError(400, 'Price must be between LKR 0.01 and 1,000,000 with up to two decimals.');
  }
  if (data.img !== undefined && typeof data.img !== 'string') throw new HttpError(400, 'Image is invalid.');
  const img = data.img?.startsWith('https://via.placeholder.com/') ? '' : data.img;
  for (const flag of ['active', 'sale', 'featured']) {
    if (data[flag] !== undefined && typeof data[flag] !== 'boolean') throw new HttpError(400, 'Invalid product flag.');
  }
  return {
    id, name: field(data.name, 1, 100, 'Product name'), price, cat: choice(data.cat, categories, 'category'),
    img: await image(db, img ?? previous?.img ?? ''),
    desc: field(data.desc ?? previous?.desc, 0, 600, 'Description'),
    tags: field(data.tags ?? previous?.tags, 0, 200, 'Tags'),
    active: data.active ?? previous?.active ?? true, sale: data.sale ?? previous?.sale ?? false,
    featured: data.featured ?? previous?.featured ?? false
  };
}

export function requestData(body, replay = false) {
  const kind = choice(body.kind, ['order', 'custom'], 'request type');
  const name = field(body.name, 2, 100, 'Name');
  const phone = field(body.phone, 8, 22, 'Phone number');
  if (!mobile.test(phone) || !/^\d{8,15}$/.test(phone.replace(/\D/g, ''))) {
    throw new HttpError(400, 'Enter a valid phone number.');
  }
  const date = body.date;
  const latest = new Date(Date.parse(today()) + 366 * 86400000).toISOString().slice(0, 10);
  if (!validDate(date) || (!replay && (date < today() || date > latest))) {
    throw new HttpError(400, 'Choose a date between today and one year from now.');
  }
  const key = body.key;
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{24,80}$/.test(key)) {
    throw new HttpError(400, 'Missing or invalid request key.');
  }
  if (body.consent !== true) throw new HttpError(400, 'Confirm that the bakery may use your details for this request.');
  const time = field(body.time, 0, 5, 'Preferred time');
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Check your preferred time.');
  const fulfillment = choice(body.fulfillment ?? (kind === 'custom' ? 'takeaway' : undefined), ['takeaway', 'delivery'], 'fulfilment method');
  const address = fulfillment === 'delivery' ? field(body.address, 5, 300, 'Delivery address') : '';
  if (kind === 'custom') {
    if (!Array.isArray(body.addons) || body.addons.length > addons.length) throw new HttpError(400, 'Invalid add-ons.');
    const weight = body.weight;
    if (typeof weight !== 'number' || weight < 1 || weight > 50 || !Number.isInteger(weight * 2)) {
      throw new HttpError(400, 'Enter a cake weight from 1 to 50 kg in 0.5 kg increments.');
    }
    return { key, kind, name, phone, date, details: {
      fulfillment, address, time,
      occasion: field(body.occasion, 0, 80, 'Occasion'), theme: field(body.theme, 0, 100, 'Theme'),
      colors: field(body.colors, 0, 100, 'Colours'), budget: field(body.budget, 0, 60, 'Budget'),
      flavor: choice(body.flavor, flavors, 'flavour'), weight,
      wording: field(body.wording, 0, 120, 'Cake inscription'), notes: field(body.notes, 0, 800, 'Design notes'),
      addons: [...new Set(body.addons.map(value => choice(value, addons, 'add-on')))].sort()
    } };
  }
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 20) {
    throw new HttpError(400, 'Your bag must contain between 1 and 20 items.');
  }
  return { key, kind, name, phone, date, details: {
    fulfillment, address, time, notes: field(body.notes, 0, 500, 'Instructions'),
    expected: integer(body.expected, 1, 10_000_000_000_000, 'Estimated total'),
    lines: body.lines.map(line => ({
      id: integer(line?.id, 1, Number.MAX_SAFE_INTEGER, 'Product'),
      message: field(line?.message, 0, 120, 'Cake message'),
      decoration: field(line?.decoration, 0, 200, 'Decoration'),
      qty: integer(line?.qty, 1, 99, 'Quantity'),
      grams: integer(line?.grams, 0, 50_000, 'Cake weight')
    }))
  } };
}

