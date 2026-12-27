import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { createStore } from '../src/store.js';
import { purgeExpired, deleteCall } from '../src/retention.js';
import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { config as baseConfig } from '../src/config.js';
import { greetingFor, noticeFor } from '../src/agents/prompts.js';

const quiet = { log() {}, warn() {}, error() {} };

function jobAt(store, daysAgo, extra = {}) {
  const created = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
  const job = store.create({ request: { to: '+14155550123', objective: 'ask_question', details: { question: 'x' } }, direction: 'outbound', ...extra });
  store.update(job.id, { created_at: created });
  return store.get(job.id);
}

test('calls past the window are purged with their recordings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-'));
  const recording = path.join(dir, 'call.json');
  fs.writeFileSync(recording, '{}');

  const store = createStore({ dataDir: null });
  const old = jobAt(store, 40, { recording_path: recording });
  const recent = jobAt(store, 2);

  const outcome = purgeExpired({ store, olderThanDays: 30, logger: quiet });
  assert.deepEqual(outcome.purged, [old.id]);
  assert.equal(store.get(old.id), null);
  assert.ok(store.get(recent.id), 'the recent call stays');
  assert.equal(fs.existsSync(recording), false, 'the recording file is gone');
});

test('retention of zero keeps everything', () => {
  const store = createStore({ dataDir: null });
  const old = jobAt(store, 400);
  const outcome = purgeExpired({ store, olderThanDays: 0, logger: quiet });
  assert.equal(outcome.disabled, true);
  assert.ok(store.get(old.id));
});

test('one call can be deleted on request', () => {
  const store = createStore({ dataDir: null });
  const job = jobAt(store, 1);
  assert.deepEqual(deleteCall({ store, id: job.id, logger: quiet }), { call_id: job.id, deleted: true });
  assert.equal(store.get(job.id), null);
  assert.equal(deleteCall({ store, id: 'call_missing', logger: quiet }), null);
});

test('the delete endpoint answers, and says when there is nothing to delete', async () => {
  const store = createStore({ dataDir: null });
  const config = {
    ...baseConfig,
    dataDir: null,
    publicBaseUrl: 'http://localhost:9999',
    wsUrl: 'ws://localhost:9999/ws',
    apiKey: '',
    retentionDays: 30,
    twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
  };
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const job = jobAt(store, 1);
    const res = await fetch(`http://127.0.0.1:${port}/api/calls/${job.id}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).deleted, true);

    const again = await fetch(`http://127.0.0.1:${port}/api/calls/${job.id}`, { method: 'DELETE' });
    assert.equal(again.status, 404);

    const purge = await fetch(`http://127.0.0.1:${port}/api/maintenance/purge`, { method: 'POST' });
    assert.equal(purge.status, 200);
    assert.equal((await purge.json()).retention_days, 30);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the opening says the call is transcribed when it is asked to', () => {
  const request = { objective: 'ask_question', details: { question: 'Do you take cards?' }, business: { name: 'Chez Amine' } };
  assert.doesNotMatch(greetingFor(request, 'en'), /transcribed/);
  assert.match(greetingFor({ ...request, recording_notice: true }, 'en'), /transcribed by an AI assistant/);
  assert.match(greetingFor({ ...request, recording_notice: true }, 'fr'), /transcrit/);
  assert.match(greetingFor({ ...request, recording_notice: true }, 'ar'), /[\u0600-\u06FF]/);
  assert.match(noticeFor('fr'), /assistant automatique/);
});
