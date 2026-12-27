import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createStore } from '../src/store.js';
import { statusReport, statusPage } from '../src/status.js';
import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { config as baseConfig } from '../src/config.js';

const quiet = { log() {}, warn() {}, error() {} };

test('the report counts today, the median response and the last five', () => {
  const now = new Date('2026-12-27T12:00:00Z');
  const calls = [
    { id: 'call_a', created_at: '2026-12-27T10:00:00Z', updated_at: '2026-12-27T10:02:00Z', result: { outcome: 'confirmed', success: true, duration_seconds: 120, latency: { first_token_p50_ms: 400 } } },
    { id: 'call_b', created_at: '2026-12-27T11:00:00Z', updated_at: '2026-12-27T11:02:00Z', result: { outcome: 'declined', success: false, duration_seconds: 60, latency: { first_token_p50_ms: 800 } } },
    { id: 'call_c', created_at: '2026-12-26T11:00:00Z', updated_at: '2026-12-26T11:02:00Z', result: { outcome: 'no_answer', success: false, duration_seconds: 30, latency: null } },
    { id: 'call_d', created_at: '2026-12-27T11:30:00Z', status: 'in_progress', updated_at: '2026-12-27T11:30:00Z', result: null },
  ];
  const report = statusReport({ calls, now, startedAt: '2026-12-27T09:00:00Z', callsEnabled: true });
  assert.equal(report.calls_today, 3);
  assert.equal(report.calls_remembered, 4);
  assert.equal(report.completed, 3);
  assert.equal(report.median_response_ms, 800);
  assert.equal(report.uptime_seconds, 3 * 60 * 60);
  assert.deepEqual(report.last_outcomes.map((c) => c.outcome), ['declined', 'confirmed', 'no_answer']);
  assert.equal(report.last_outcomes.length, 3);
});

test('the page shows the numbers and no transcript', () => {
  const html = statusPage({ report: statusReport({ calls: [], now: new Date('2026-12-27T12:00:00Z'), callsEnabled: false }) });
  assert.match(html, /Call Relay/);
  assert.match(html, /kill switch is on/);
  assert.match(html, /No calls yet/);
  // It may say the word "transcripts"; it must not contain one.
  assert.doesNotMatch(html, /voicePrompt|PERSON:|AGENT:/);
});

test('the endpoints answer', async () => {
  const store = createStore({ dataDir: null });
  const config = {
    ...baseConfig,
    dataDir: null,
    publicBaseUrl: 'http://localhost:9999',
    wsUrl: 'ws://localhost:9999/ws',
    apiKey: '',
    twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
  };
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const json = await fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.json());
    assert.equal(json.up, true);
    assert.equal(json.calls_today, 0);
    assert.ok(json.started_at);

    const page = await fetch(`http://127.0.0.1:${port}/status`).then((r) => r.text());
    assert.match(page, /Median response/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the console page renders its form and its live panels', async () => {
  const { consolePage } = await import('../src/views/app-page.js');
  const html = consolePage();
  assert.match(html, /Call Relay console/);
  for (const id of ['form', 'recipe', 'objective', 'to', 'place', 'start', 'transcript', 'fields']) {
    assert.match(html, new RegExp(`id="${id}"`), `the console is missing #${id}`);
  }
  assert.match(html, /\/api\/plan/);
  assert.match(html, /\/api\/calls\?dry_run=1/);
  assert.match(html, /no Twilio number is bought here/);
});
