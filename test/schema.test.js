import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { validateResult, validateAgainst, RESULT_SCHEMA, RESULT_SCHEMA_VERSION } from '../src/schema.js';
import { normalizeResult, parseCallRequest } from '../src/result.js';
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
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

const request = parseCallRequest({
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
}).request;

const transcript = [
  { role: 'agent', text: 'A table for two on January 2nd at eight, under Zouhir.' },
  { role: 'person', text: 'Yes, that works. Your reference is R four four seven one.' },
];

test('a real result keeps the published contract', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'R-4471', date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir', summary: 'Booked.' },
    {
      callId: 'call_schema',
      seconds: 90,
      direction: 'outbound',
      transcript,
      request,
      objective: 'book_table',
      startedAt: '2026-12-27T10:00:00.000Z',
      endedAt: '2026-12-27T10:01:30.000Z',
    },
  );
  const check = validateResult(result);
  assert.deepEqual(check.errors, []);
  assert.equal(check.ok, true);
  assert.equal(check.version, RESULT_SCHEMA_VERSION);
});

test('the validator names what is wrong, in words', () => {
  const broken = { call_id: 'call_x', outcome: 'maybe', success: true, confirmation: { time: '8pm' } };
  const { ok, errors } = validateResult(broken);
  assert.equal(ok, false);
  assert.ok(errors.some((error) => /result.status is missing/.test(error)));
  assert.ok(errors.some((error) => /not one of/.test(error)));
  assert.ok(errors.some((error) => /success is true while the outcome is not confirmed/.test(error)));
  assert.ok(errors.some((error) => /not HH:MM/.test(error)));
});

test('types are checked, not just presence', () => {
  const errors = validateAgainst(RESULT_SCHEMA.properties.confirmation, { reference: 12, date: null, time: null, party_size: 'two', name: null, notes: null }, 'confirmation');
  assert.ok(errors.some((error) => /confirmation.reference should be string or null/.test(error)));
  assert.ok(errors.some((error) => /confirmation.party_size should be integer or null/.test(error)));
});

test('the schema is published at /api/schema', async () => {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const body = await fetch(`http://127.0.0.1:${port}/api/schema`).then((r) => r.json());
    assert.equal(body.version, RESULT_SCHEMA_VERSION);
    assert.equal(body.schema.title, 'Voice call result');
    assert.ok(body.schema.required.includes('outcome'));
    assert.ok(body.schema.properties.outcome.enum.includes('needs_approval'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('result_language reaches the request and the result', () => {
  const parsed = parseCallRequest({ to: '+14155550123', objective: 'ask_question', details: { question: 'x' }, language: 'fr', result_language: 'en' });
  assert.equal(parsed.request.result_language, 'en');
  assert.equal(parseCallRequest({ to: '+14155550123', objective: 'ask_question', details: { question: 'x' }, result_language: 'es' }).ok, false);
  const result = normalizeResult({ outcome: 'declined', summary: 'No.' }, { callId: 'c', seconds: 10, request: parsed.request });
  assert.equal(result.result_language, 'en');
});
