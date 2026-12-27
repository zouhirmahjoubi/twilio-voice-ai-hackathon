import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

import { comparisonRow, compare } from '../src/compare.js';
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

async function boot() {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { port, store, close: () => new Promise((resolve) => server.close(resolve)) };
}

function driveCall(port, callId, utterances) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue = [...utterances];
    let speaking = false;
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('relay drive timed out'));
    }, 8000);
    socket.on('open', () => {
      socket.send(JSON.stringify({ type: 'setup', sessionId: 'VXtest', callSid: 'CAtest', from: '+15550000000', to: '+15551111111', direction: 'outbound', customParameters: { call_id: callId } }));
    });
    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== 'text' || !message.last || speaking) return;
      speaking = true;
      const next = queue.shift();
      if (next == null) return;
      setTimeout(() => {
        speaking = false;
        socket.send(JSON.stringify({ type: 'prompt', voicePrompt: next, last: true }));
      }, 20);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on('error', reject);
  });
}

async function until(fn, timeoutMs = 4000) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test('a row carries what a comparison needs', () => {
  const job = { id: 'call_a', request: { to: '+14155550123' }, label: 'Amine Plumbing' };
  const row = comparisonRow(job, {
    outcome: 'confirmed',
    success: true,
    confirmation: { time: '09:00', date: '2027-01-02', reference: 'R-1' },
    summary: 'They can come out for 35 dollars.',
    duration_seconds: 95,
    cost: { total_usd: 0.12 },
    transcript: [{ role: 'person', text: 'Callout is 35 dollars.' }],
  });
  assert.equal(row.time, '09:00');
  assert.deepEqual(row.price, { amount: 35, currency: 'USD' });
  assert.equal(row.cost_usd, 0.12);
});

test('the ranking follows the rule and ignores calls that did not succeed', () => {
  const rows = [
    { call_id: 'a', to: '+1', label: 'A', success: true, time: '11:00', price: { amount: 40, currency: 'USD' } },
    { call_id: 'b', to: '+2', label: 'B', success: true, time: '09:00', price: { amount: 60, currency: 'USD' } },
    { call_id: 'c', to: '+3', label: 'C', success: false, time: '08:00', price: { amount: 10, currency: 'USD' } },
  ];
  const byTime = compare(rows, { by: 'time' });
  assert.deepEqual(byTime.ranked.map((r) => r.call_id), ['b', 'a', 'c']);
  assert.equal(byTime.best.call_id, 'b');
  assert.match(byTime.best_reason, /earliest time \(09:00\)/);

  const byPrice = compare(rows, { by: 'price' });
  assert.deepEqual(byPrice.ranked.map((r) => r.call_id), ['a', 'b', 'c']);
  assert.equal(byPrice.best.call_id, 'a');
  assert.match(byPrice.best_reason, /lowest price \(40 USD\)/);

  const nothing = compare([{ call_id: 'z', success: false, time: null, price: null }], { by: 'price' });
  assert.equal(nothing.best, null);
  assert.match(nothing.best_reason, /no call came back with a price/);
});

test('a chain can be asked for a comparison, and says which one won', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/chains?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        targets: [{ to: '+14155550123', label: 'First' }, { to: '+14155550124', label: 'Second' }],
        objective: 'ask_question',
        details: { question: 'Can you come out today, and how much is a callout?' },
        compare_by: 'time',
        must_have: ['deposit'],
      }),
    }).then((r) => r.json());

    const turns = (quote) => [
      'Garage Atlas, good morning.',
      `We can come out at nine tomorrow. Callout is ${quote} dollars.`,
      'Table for two, Friday eight pm, your reference is R four four seven one.',
      "Yes, that's right.",
    ];
    await driveCall(ctx.port, created.first_call_id, turns(35));

    const advanced = await until(async () => {
      const chain = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${created.chain_id}`).then((r) => r.json());
      return chain.targets.length === 2 && chain.targets[1].call_id ? chain : null;
    });
    await driveCall(ctx.port, advanced.targets[1].call_id, turns(25));

    const finished = await until(async () => {
      const chain = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${created.chain_id}`).then((r) => r.json());
      return chain.comparison && chain.comparison.ranked.every((row) => row.outcome) ? chain : null;
    });
    assert.equal(finished.comparison.by, 'time');
    assert.equal(finished.comparison.ranked.length, 2);
    assert.ok(finished.comparison.ranked.every((row) => row.label));
  } finally {
    await ctx.close();
  }
});

test('an unknown compare rule is refused', async () => {
  const ctx = await boot();
  try {
    const bad = await fetch(`http://127.0.0.1:${ctx.port}/api/chains`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['+14155550123'], objective: 'ask_question', details: { question: 'x' }, compare_by: 'vibes' }),
    });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).details.join(' '), /compare_by/);
  } finally {
    await ctx.close();
  }
});
