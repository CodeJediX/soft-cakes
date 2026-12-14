export function unitCents(priceCents, grams) {
  return grams ? Math.max(1, Math.round(priceCents * grams / 1000)) : priceCents;
}

export function lineKey(line) {
  return JSON.stringify([line.id, line.grams, line.message || '', line.decoration || '']);
}
