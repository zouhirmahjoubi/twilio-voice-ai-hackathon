import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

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
  callTimeoutSeconds: 30,
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

async function boot() {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, store, close: () => new Promise((r) => server.close(r)) };
}

function open(port, onMessage) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  socket.on('message', (raw) => onMessage(JSON.parse(raw.toString())));
  return new Promise((resolve) => socket.on('open', () => resolve(socket)));
}

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

test('a reconnect keeps the same session instead of greeting the caller again', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    }).then((r) => r.json());

    const first = [];
    const socket = await open(ctx.port, (message) => first.push(message));
    socket.send(JSON.stringify({
      type: 'setup',
      sessionId: 'VX1',
      callSid: 'CAsame',
      from: '+15550000000',
      to: '+15551111111',
      direction: 'outbound',
      customParameters: { call_id: created.call_id },
    }));
    await new Promise((r) => setTimeout(r, 300));

    const second = [];
    const reconnect = await open(ctx.port, (message) => second.push(message));
    reconnect.send(JSON.stringify({
      type: 'setup',
      sessionId: 'VX1',
      callSid: 'CAsame',
      connectionType: 'reconnect',
      reconnectAttempt: 1,
      customParameters: { call_id: created.call_id },
    }));
    await new Promise((r) => setTimeout(r, 300));

    const reconnected = second.filter((m) => m.type === 'text').map((m) => m.token).join(' ');
    assert.match(reconnected, /lost you for a second/);
    // The greeting belongs to the first connection only.
    assert.ok(!reconnected.includes('AI assistant calling for'));

    const job = ctx.store.get(created.call_id);
    assert.ok(job.transcript.some((turn) => turn.text.includes('reconnected')));

    socket.close();
    reconnect.close();
  } finally {
    await ctx.close();
  }
});

test('the agent can press digits for an automated menu', async () => {
  const { createOutboundAgent } = await import('../src/agents/outbound.js');
  const store = createStore({ dataDir: null });
  const { parseCallRequest } = await import('../src/result.js');
  const request = parseCallRequest(booking).request;
  const job = store.create({ request, direction: 'outbound' });
  const agent = createOutboundAgent({ job, llm: createMockLLM(), config, onFinished: async () => {}, logger: quiet });

  const pressed = [];
  const recorded = [];
  const session = { sink: { sendDigits: (digits) => pressed.push(digits) }, record: (role, text) => recorded.push(text) };

  await agent.handleToolCall('press_digits', { digits: '1ww2' }, { session });
  assert.deepEqual(pressed, ['1ww2']);
  assert.match(recorded[0], /pressed 1ww2/);
});
