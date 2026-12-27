import test from 'node:test';
import assert from 'node:assert/strict';

import { createLogger, callFields } from '../src/log.js';

function capture() {
  const lines = [];
  const sink = { log: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) };
  return { lines, sink };
}

test('json mode writes one parseable line per event', () => {
  const { lines, sink } = capture();
  const logger = createLogger({ json: true, sink });
  logger.relay('prompt', callFields({ callId: 'call_1', callSid: 'CA1', sessionId: 'VX1' }));
  logger.error('turn failed: rate limited', { call_id: 'call_1', code: 64109 });

  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.equal(first.level, 'log');
  assert.equal(first.msg, 'relay:prompt');
  assert.equal(first.event, 'prompt');
  assert.equal(first.call_id, 'call_1');
  assert.equal(first.call_sid, 'CA1');
  assert.equal(first.session_id, 'VX1');
  assert.ok(Date.parse(first.ts));

  const second = JSON.parse(lines[1]);
  assert.equal(second.level, 'error');
  assert.equal(second.code, 64109);
});

test('the human format stays readable', () => {
  const { lines, sink } = capture();
  const logger = createLogger({ json: false, sink });
  logger.log('relay:prompt', { call_id: 'call_1' });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^relay:prompt /);
  assert.match(lines[0], /call_1/);
});

test('callFields only carries the ids it has', () => {
  assert.deepEqual(callFields({ callId: 'call_1' }), { call_id: 'call_1' });
  assert.deepEqual(callFields({}), {});
  assert.deepEqual(callFields({ callSid: 'CA1', code: 0 }), { call_sid: 'CA1', code: 0 });
});
