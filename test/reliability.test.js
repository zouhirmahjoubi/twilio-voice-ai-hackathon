import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { reliabilityFor, orderByReliability } from '../src/reliability.js';
import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = {
  ...baseConfig,
  dataDir: null,
  publicBaseUrl: 'http://localhost:9999',
  wsUrl: 'ws://localhost:9999/ws',
  apiKey: '',
  duplicateWindowMinutes: 0,
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

const call = (to, outcome, success, extra = {}) => ({
  id: `call_${to}_${Math.random().toString(16).slice(2, 8)}`,
  request: { to, objective: 'ask_question' },
  result: { outcome, success },
  created_at: '2026-12-27T09:00:00Z',
  updated_at: '2026-12-27T09:01:00Z',
  ...extra,
});

test('the score counts answered calls, not just calls', () => {
  const stats = reliabilityFor([
    call('+1', 'confirmed', true),
    call('+1', 'reached_human', false),
    call('+1', 'no_answer', false),
    call('+2', 'voicemail', false),
    call('+3', 'confirmed', true),
  ]);
  const byNumber = Object.fromEntries(stats.map((entry) => [entry.to, entry]));
  assert.equal(byNumber['+1'].calls, 3);
  assert.equal(byNumber['+1'].answered, 2);
  assert.equal(byNumber['+1'].answer_rate, 0.67);
  assert.equal(byNumber['+1'].success_rate, 0.33);
  assert.equal(byNumber['+2'].answer_rate, 0);
  assert.equal(stats[0].to, '+3', 'the number that answered and succeeded comes first');
});

test('ordering puts known-good numbers first and keeps the rest in order', () => {
  const stats = reliabilityFor([call('+2', 'confirmed', true), call('+3', 'no_answer', false)]);
  const ordered = orderByReliability([{ to: '+1' }, { to: '+2' }, { to: '+3' }, { to: '+4' }], stats);
  // A number that answered goes first, the ones with no history keep their
  // order in the middle, and the one that never answers goes last.
  assert.deepEqual(ordered.map((target) => target.to), ['+2', '+1', '+4', '+3']);
});

test('the endpoint reports the numbers', async () => {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const job = store.create({ request: { to: '+14155550123', objective: 'ask_question', details: { question: 'x' } }, direction: 'outbound' });
    store.update(job.id, { status: 'completed', result: { outcome: 'confirmed', success: true } });

    const body = await fetch(`http://127.0.0.1:${port}/api/reliability`).then((r) => r.json());
    assert.equal(body.count, 1);
    assert.equal(body.numbers[0].to, '+14155550123');
    assert.equal(body.numbers[0].answer_rate, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a chain can be asked to dial the reliable numbers first', async () => {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const good = store.create({ request: { to: '+14155550124', objective: 'ask_question', details: { question: 'x' } }, direction: 'outbound' });
    store.update(good.id, { status: 'completed', result: { outcome: 'confirmed', success: true } });
    const bad = store.create({ request: { to: '+14155550123', objective: 'ask_question', details: { question: 'x' } }, direction: 'outbound' });
    store.update(bad.id, { status: 'completed', result: { outcome: 'no_answer', success: false } });

    const created = await fetch(`http://127.0.0.1:${port}/api/chains?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        targets: ['+14155550123', '+14155550124'],
        objective: 'ask_question',
        details: { question: 'Can you come out today?' },
        prefer_reliable: true,
      }),
    }).then((r) => r.json());
    assert.equal(created.targets[0].to, '+14155550124', 'the number that answers is dialled first');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
