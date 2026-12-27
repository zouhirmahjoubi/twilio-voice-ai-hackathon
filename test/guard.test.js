import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';
import { usageToday, spendCheck, findDuplicate } from '../src/guard.js';

const quiet = { log() {}, warn() {}, error() {} };

function makeConfig(extra = {}) {
  return {
    ...baseConfig,
    dataDir: null,
    publicBaseUrl: 'http://localhost:9999',
    wsUrl: 'ws://localhost:9999/ws',
    apiKey: '',
    duplicateWindowMinutes: 10,
    dailySpendCapUsd: 0,
    callsEnabled: true,
    twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
    ...extra,
  };
}

async function boot(extra = {}) {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config: makeConfig(extra), logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { port, store, close: () => new Promise((resolve) => server.close(resolve)) };
}

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

function post(port, path, body, headers = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('usage adds up today only', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const jobs = [
    { id: 'a', created_at: '2026-12-27T09:00:00Z', result: { duration_seconds: 120, cost: { total_usd: 0.17 } } },
    { id: 'b', created_at: '2026-12-27T09:30:00Z', result: { duration_seconds: 60, cost: { total_usd: 0.09 } } },
    { id: 'c', created_at: '2026-12-26T09:00:00Z', result: { duration_seconds: 600, cost: { total_usd: 0.9 } } },
  ];
  const usage = usageToday(jobs, { now });
  assert.equal(usage.calls, 2);
  assert.equal(usage.minutes, 3);
  assert.equal(usage.estimated_usd, 0.26);
});

test('the spend cap refuses, and a cap of zero never does', () => {
  assert.equal(spendCheck({ estimated_usd: 99 }, 0).allowed, true);
  const refused = spendCheck({ estimated_usd: 5.5 }, 5);
  assert.equal(refused.allowed, false);
  assert.match(refused.reason, /cap/);
});

test('a duplicate is the same number and objective inside the window', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const jobs = [{ id: 'a', created_at: '2026-12-27T09:55:00Z', request: { to: '+14155550123', objective: 'book_table' } }];
  assert.ok(findDuplicate(jobs, { to: '+14155550123', objective: 'book_table', now }));
  assert.equal(findDuplicate(jobs, { to: '+14155550123', objective: 'ask_question', now }), null);
  assert.equal(findDuplicate(jobs, { to: '+14155550199', objective: 'book_table', now }), null);
  assert.equal(findDuplicate(jobs, { to: '+14155550123', objective: 'book_table', windowMinutes: 1, now }), null);
});

test('the same request twice makes one call', async () => {
  const ctx = await boot();
  try {
    const first = await post(ctx.port, '/api/calls?dry_run=1', booking, { 'idempotency-key': 'abc-123' }).then((r) => r.json());
    const again = await post(ctx.port, '/api/calls?dry_run=1', booking, { 'idempotency-key': 'abc-123' }).then(async (r) => ({ status: r.status, body: await r.json() }));
    assert.equal(again.status, 200);
    assert.equal(again.body.idempotent_replay, true);
    assert.equal(again.body.call_id, first.call_id);
    assert.equal(ctx.store.list().length, 1, 'one call, not two');
  } finally {
    await ctx.close();
  }
});

test('the same number and objective twice is refused unless it is meant', async () => {
  const ctx = await boot();
  try {
    await post(ctx.port, '/api/calls?dry_run=1', booking).then((r) => r.json());
    const duplicate = await post(ctx.port, '/api/calls?dry_run=1', booking);
    assert.equal(duplicate.status, 409);
    const body = await duplicate.json();
    assert.equal(body.error, 'duplicate_call');
    assert.match(body.detail, /minutes ago/);

    const allowed = await post(ctx.port, '/api/calls?dry_run=1', { ...booking, allow_duplicate: true });
    assert.equal(allowed.status, 202);
    assert.equal(ctx.store.list().length, 2);
  } finally {
    await ctx.close();
  }
});

test('the kill switch stops new calls and can be turned back on', async () => {
  const ctx = await boot();
  try {
    const off = await post(ctx.port, '/api/kill-switch', { enabled: false }).then((r) => r.json());
    assert.equal(off.calls_enabled, false);

    const refused = await post(ctx.port, '/api/calls?dry_run=1', booking);
    assert.equal(refused.status, 503);
    assert.equal((await refused.json()).error, 'calls_disabled');
    assert.equal(ctx.store.list().length, 0);

    const usage = await fetch(`http://127.0.0.1:${ctx.port}/api/usage`).then((r) => r.json());
    assert.equal(usage.calls_enabled, false);

    await post(ctx.port, '/api/kill-switch', { enabled: true });
    const allowed = await post(ctx.port, '/api/calls?dry_run=1', booking);
    assert.equal(allowed.status, 202);

    const bad = await post(ctx.port, '/api/kill-switch', { enabled: 'maybe' });
    assert.equal(bad.status, 400);
  } finally {
    await ctx.close();
  }
});

test('a call past the daily cap is refused with the numbers', async () => {
  const ctx = await boot({ dailySpendCapUsd: 0.05 });
  try {
    // A finished call from today already spends the cap.
    const job = ctx.store.create({ request: { ...booking, to: '+14155550123', objective: 'ask_question', details: { question: 'x' } }, direction: 'outbound' });
    ctx.store.update(job.id, {
      status: 'completed',
      result: { outcome: 'confirmed', success: true, duration_seconds: 300, cost: { total_usd: 0.4 } },
    });

    const refused = await post(ctx.port, '/api/calls?dry_run=1', { ...booking, to: '+14155550177' });
    assert.equal(refused.status, 402);
    const body = await refused.json();
    assert.equal(body.error, 'spend_cap_reached');
    assert.equal(body.cap_usd, 0.05);

    const forced = await post(ctx.port, '/api/calls?dry_run=1', { ...booking, to: '+14155550177', force: true });
    assert.equal(forced.status, 202, 'force overrides the cap deliberately');

    const usage = await fetch(`http://127.0.0.1:${ctx.port}/api/usage`).then((r) => r.json());
    assert.equal(usage.cap_usd, 0.05);
    assert.equal(usage.remaining_usd, 0);
    assert.ok(usage.estimated_usd >= 0.4);
  } finally {
    await ctx.close();
  }
});
