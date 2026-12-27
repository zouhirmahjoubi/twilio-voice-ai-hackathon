import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';
import { parseCallRequest } from '../src/result.js';
import { compilePlan, describeStop, extractionSchema } from '../src/plan.js';
import { languageProfile } from '../src/languages.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = {
  ...baseConfig,
  dataDir: null,
  publicBaseUrl: 'http://localhost:9999',
  wsUrl: 'ws://localhost:9999/ws',
  apiKey: '',
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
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

test('one place turns intent into opening, prompt, stop condition and schema', () => {
  const request = parseCallRequest({ ...booking, must_ask: ['Is there a dress code?', 'Is there a deposit?'] }).request;
  const plan = compilePlan({ request, today: '2026-12-27', language: languageProfile('en') });

  assert.match(plan.opening, /AI assistant calling for Zouhir/);
  assert.match(plan.systemPrompt, /Book a table for 2 people/);
  assert.match(plan.systemPrompt, /WHAT YOU MUST FIND OUT/);
  assert.match(plan.systemPrompt, /Is there a dress code\?/);
  assert.match(plan.stopCondition, /the booking is confirmed/);
  assert.match(plan.stopCondition, /Is there a deposit\?/);
  assert.deepEqual(plan.extractionSchema.required, ['outcome']);
  assert.ok(plan.extractionSchema.properties.includes('reference'));
  assert.equal(plan.must_ask.length, 2);
});

test('the stop condition is honest when nothing extra is required', () => {
  const request = parseCallRequest({ ...booking, objective: 'ask_question', details: { question: 'Do you take cards?' } }).request;
  const line = describeStop(request, []);
  assert.match(line, /the question is answered/);
  assert.doesNotMatch(line, /each of these/);
  assert.deepEqual(Object.keys(extractionSchema()), ['type', 'properties', 'required']);
});

test('must_ask is validated, not guessed', () => {
  assert.equal(parseCallRequest({ ...booking, must_ask: 'dress code' }).ok, false);
  assert.equal(parseCallRequest({ ...booking, must_ask: [''] }).ok, false);
  assert.equal(parseCallRequest({ ...booking, must_ask: Array.from({ length: 9 }, () => 'q') }).ok, false);
});

test('the plan endpoint answers without dialling or spending', async () => {
  const ctx = await boot();
  try {
    const res = await fetch(`http://127.0.0.1:${ctx.port}/api/plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, must_ask: ['Is there a dress code?'] }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.plan.opening, /AI assistant/);
    assert.match(body.plan.stopCondition, /dress code/);
    assert.match(body.note, /No call was placed/);
    assert.equal(ctx.store.list().length, 0, 'no call job was created');

    const bad = await fetch(`http://127.0.0.1:${ctx.port}/api/plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, to: 'nope' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await ctx.close();
  }
});
