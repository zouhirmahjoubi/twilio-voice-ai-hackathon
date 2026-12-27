import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCallWindow, localTimeIn } from '../src/hours.js';
import { createSuppressionList } from '../src/suppression.js';

test('the guard reads the business local time, not the server time', () => {
  // 2026-12-27T03:00Z is 03:00 in Casablanca (UTC+0 in winter) and 12:00 in Tokyo.
  const now = new Date('2026-12-27T03:00:00Z');
  assert.equal(localTimeIn('Africa/Casablanca', now).hhmm, '03:00');
  assert.equal(localTimeIn('Asia/Tokyo', now).hhmm, '12:00');

  const closed = checkCallWindow({ timeZone: 'Africa/Casablanca', earliest: '08:00', latest: '21:00', now });
  assert.equal(closed.allowed, false);
  assert.match(closed.reason, /03:00/);
  assert.ok(closed.next_opening);

  const open = checkCallWindow({ timeZone: 'Asia/Tokyo', earliest: '08:00', latest: '21:00', now });
  assert.equal(open.allowed, true);
});

test('an unknown timezone refuses instead of guessing', () => {
  const result = checkCallWindow({ timeZone: 'Mars/Olympus', now: new Date() });
  assert.equal(result.allowed, false);
  assert.match(result.reason, /Unknown timezone/);
});

test('a number can be suppressed, checked and released', () => {
  const list = createSuppressionList({ dataDir: null });
  assert.equal(list.has('+1 (415) 555-0123'), null);
  list.add('+1 (415) 555-0123', 'asked not to be called');
  assert.equal(list.has('+14155550123').reason, 'asked not to be called');
  assert.equal(list.remove('+14155550123'), true);
  assert.equal(list.has('+14155550123'), null);
});
