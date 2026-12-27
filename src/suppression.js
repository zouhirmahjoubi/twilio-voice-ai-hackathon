import fs from 'node:fs';
import path from 'node:path';

/**
 * Numbers that must never be dialled again: a business that asked not to be
 * called, a wrong number, a test line. Checked before every dial, because one
 * complaint ends the product and this check is a table lookup.
 */
export function createSuppressionList({ dataDir } = {}) {
  const file = dataDir ? path.join(dataDir, 'suppression.json') : null;
  const entries = new Map();

  if (file && fs.existsSync(file)) {
    try {
      for (const entry of JSON.parse(fs.readFileSync(file, 'utf8')).entries ?? []) {
        entries.set(entry.number, entry);
      }
    } catch (err) {
      console.warn('[suppression] could not read the list:', err.message);
    }
  }

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ entries: [...entries.values()] }, null, 2));
    } catch (err) {
      console.warn('[suppression] could not save the list:', err.message);
    }
  }

  return {
    add(number, reason = 'requested') {
      const entry = { number: normalize(number), reason, added_at: new Date().toISOString() };
      entries.set(entry.number, entry);
      persist();
      return entry;
    },
    remove(number) {
      const removed = entries.delete(normalize(number));
      persist();
      return removed;
    },
    has(number) {
      return entries.get(normalize(number)) ?? null;
    },
    list() {
      return [...entries.values()];
    },
  };
}

function normalize(number) {
  return String(number ?? '').replace(/[^\d+]/g, '');
}
