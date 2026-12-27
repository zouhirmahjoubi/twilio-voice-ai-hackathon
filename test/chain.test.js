import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';
import { normalizeTargets, isComplete, nextStep, createChain } from '../src/chain.js';
import { callsToCsv, chainToCsv } from '../src/table.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = {
  ...baseConfig,
  dataDir: null,
  publicBaseUrl: 'http://localhost:9999',
  wsUrl: 'ws://localhost:9999/ws',
  apiKey: '',
  callTimeoutSeconds: 30,
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

async function boot() {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, port, store, close: () => new Promise((resolve) => server.close(resolve)) };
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
      socket.send(
        JSON.stringify({
          type: 'setup',
          sessionId: 'VXtest',
          callSid: 'CAtest',
          from: '+15550000000',
          to: '+15551111111',
          direction: 'outbound',
          customParameters: { call_id: callId },
        }),
      );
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

const booking = {
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

const turns = [
  'Chez Amine, good evening.',
  'Two at eight on Friday? Yes, that works. And the name?',
  'Table for two, Friday eight pm, your reference is R four four seven one.',
  "Yes, that's right.",
];

test('targets are validated: E.164 only, at most ten', () => {
  assert.equal(normalizeTargets([]).ok, false);
  assert.equal(normalizeTargets(['nope']).ok, false);
  const many = Array.from({ length: 11 }, (_, i) => `+1415555010${i % 10}`);
  assert.match(normalizeTargets(many).errors.join(' '), /at most 10/);

  const ok = normalizeTargets(['+14155550123', { to: '+212 653 926 665', label: 'Riad' }]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.targets, [
    { to: '+14155550123', label: null },
    { to: '+212653926665', label: 'Riad' },
  ]);
});

test('a result is complete only when every required field is there', () => {
  const result = { success: true, confirmation: { time: '20:00', name: 'Zouhir' } };
  assert.equal(isComplete(result, { mustHave: [] }), true);
  assert.equal(isComplete(result, { mustHave: ['time'] }), true);
  assert.equal(isComplete(result, { mustHave: ['deposit'] }), false);
  assert.equal(isComplete({ success: false, confirmation: { time: '20:00' } }, { mustHave: ['time'] }), false);
  assert.equal(isComplete({ success: true, confirmation: { name: '   ' } }, { mustHave: ['name'] }), false);
});

test('the chain stops on a complete result and moves on otherwise', () => {
  const chain = createChain({ request: { objective: 'ask_question' }, targets: [{ to: '+14155550123' }, { to: '+14155550124' }] });
  assert.deepEqual(nextStep(chain, { result: { success: true } }), { action: 'stop', reason: 'complete' });
  assert.deepEqual(nextStep(chain, { result: { success: false } }), { action: 'continue', index: 1 });
  chain.current = 1;
  assert.deepEqual(nextStep(chain, { result: { success: false } }), { action: 'stop', reason: 'targets_exhausted' });
});

test('the table escapes commas and quotes', () => {
  const csv = callsToCsv([
    {
      id: 'call_1',
      request: { to: '+14155550123', objective: 'ask_question' },
      created_at: '2026-12-27T00:00:00.000Z',
      updated_at: '2026-12-27T00:01:00.000Z',
      result: { outcome: 'confirmed', success: true, confirmation: { note: 'two, "quiet" table' }, summary: 'line one\nline two', cost: { minutes: 1.2, total_usd: 0.1 } },
    },
  ]);
  assert.match(csv.split('\n')[0], /^call_id,chain_id,target/);
  assert.match(csv, /"\{""note"":""two, \\""quiet\\"" table""\}"/);
  assert.match(csv, /"line one\nline two"/);

  const chainCsv = chainToCsv({ rows: [{ index: 0, to: '+14155550123', label: null, call_id: 'call_1', status: 'completed', outcome: 'confirmed', success: true, fields: { time: '20:00' }, minutes: 1, cost_usd: 0.08, error: null }] });
  assert.match(chainCsv, /^index,target,label/);
  assert.match(chainCsv, /call_1/);
});

test('a chain calls the next number when the first result is not complete', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/chains?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, targets: ['+14155550123', '+14155550124'], must_have: ['deposit'] }),
    }).then((r) => r.json());
    assert.equal(created.status, 'running');
    assert.equal(created.targets.length, 1, 'only the first target is dialled up front');
    const chainId = created.chain_id;

    await driveCall(ctx.port, created.first_call_id, turns);

    const advanced = await until(async () => {
      const chain = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${chainId}`).then((r) => r.json());
      return chain.targets.length === 2 && chain.targets[1].call_id ? chain : null;
    });
    assert.equal(advanced.status, 'running');
    assert.equal(advanced.targets[0].outcome, 'confirmed');
    assert.equal(advanced.targets[0].to, '+14155550123');
    assert.equal(advanced.targets[1].to, '+14155550124');
    assert.equal(advanced.winner_call_id, null, 'no complete result yet, so no winner');

    await driveCall(ctx.port, advanced.targets[1].call_id, turns);

    const exhausted = await until(async () => {
      const chain = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${chainId}`).then((r) => r.json());
      return chain.status === 'exhausted' ? chain : null;
    });
    assert.equal(exhausted.stop_reason, 'targets_exhausted');

    const csv = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${chainId}/table.csv`).then((r) => r.text());
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 3, 'header plus one row per target');
    assert.match(lines[1], /\+14155550123/);
    assert.match(lines[2], /\+14155550124/);

    const all = await fetch(`http://127.0.0.1:${ctx.port}/api/table.csv`).then((r) => r.text());
    assert.equal(all.trim().split('\n').length, 3);
  } finally {
    await ctx.close();
  }
});

test('a chain stops at the first complete result and never dials the rest', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/chains?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, targets: ['+14155550123', '+14155550124'], must_have: ['time'] }),
    }).then((r) => r.json());

    await driveCall(ctx.port, created.first_call_id, turns);

    const done = await until(async () => {
      const chain = await fetch(`http://127.0.0.1:${ctx.port}/api/chains/${created.chain_id}`).then((r) => r.json());
      return chain.status === 'done' ? chain : null;
    });
    assert.equal(done.stop_reason, 'complete');
    assert.equal(done.winner_call_id, created.first_call_id);
    assert.equal(done.targets.length, 1, 'the second number was never called');
    assert.equal(done.winner.confirmation.time, '20:00');
  } finally {
    await ctx.close();
  }
});

test('a chain rejects a bad target list and a bad request', async () => {
  const ctx = await boot();
  try {
    const bad = await fetch(`http://127.0.0.1:${ctx.port}/api/chains`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, targets: ['not-a-number'] }),
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'invalid_request');

    const badRequest = await fetch(`http://127.0.0.1:${ctx.port}/api/chains`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['+14155550123'], objective: 'book_table', details: {} }),
    });
    assert.equal(badRequest.status, 400);
    assert.match((await badRequest.json()).details.join(' '), /party_size/);
  } finally {
    await ctx.close();
  }
});
