import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { PROFILES, getProfile, applyProfile, profileRules } from '../src/profiles.js';
import { parseCallRequest } from '../src/result.js';
import { compilePlan } from '../src/plan.js';
import { languageProfile } from '../src/languages.js';
import { greetingFor } from '../src/agents/prompts.js';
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

const booking = { to: '+212653926665', objective: 'book_table', business: { name: 'Chez Amine' }, details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' } };

test('the Morocco profile is French on the line and Arabic in the answer', () => {
  const applied = applyProfile({ ...booking, profile: 'morocco' });
  assert.equal(applied.ok, true);
  assert.equal(applied.body.language, 'fr');
  assert.equal(applied.body.result_language, 'ar');
  assert.match(applied.profile.caveat, /No Darija voice/);

  // The caller wins over the profile.
  const own = applyProfile({ ...booking, profile: 'morocco', language: 'en', result_language: 'en' });
  assert.equal(own.body.language, 'en');
  assert.equal(own.body.result_language, 'en');

  assert.equal(applyProfile({ profile: 'atlantis' }).ok, false);
  assert.equal(applyProfile({}).profile, null);
  assert.equal(getProfile('MOROCCO').name, 'morocco');
  assert.deepEqual(Object.keys(PROFILES), ['morocco']);
});

test('the profile puts the local way into the prompt', () => {
  const applied = applyProfile({ ...booking, profile: 'morocco' });
  const parsed = parseCallRequest(applied.body);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.request.profile, 'morocco');
  const plan = compilePlan({ request: parsed.request, today: '2026-12-27', language: languageProfile(parsed.request.language) });
  assert.match(plan.systemPrompt, /THE LOCAL WAY/);
  assert.match(plan.systemPrompt, /Darija/);
  assert.match(plan.systemPrompt, /Modern Standard Arabic/);
  // French opening, because the profile says French on the line.
  assert.match(plan.opening, /Bonjour, je suis un assistant automatique/);
  assert.match(profileRules(null), /^$/);
});

test('a profile request reaches the API and the plan endpoint', async () => {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const planned = await fetch(`http://127.0.0.1:${port}/api/plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, profile: 'morocco' }),
    }).then((r) => r.json());
    assert.equal(planned.request.language, 'fr');
    assert.equal(planned.request.result_language, 'ar');
    assert.match(planned.plan.systemPrompt, /THE LOCAL WAY/);

    const created = await fetch(`http://127.0.0.1:${port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, profile: 'morocco' }),
    }).then((r) => r.json());
    assert.ok(created.call_id);
    const job = store.get(created.call_id);
    assert.equal(job.request.language, 'fr');
    assert.equal(job.request.result_language, 'ar');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the profile never claims a Darija voice', () => {
  const greeting = greetingFor({ ...booking, language: 'fr' }, 'fr');
  assert.match(greeting, /assistant automatique/);
  assert.match(PROFILES.morocco.caveat, /understands Darija/);
  assert.match(PROFILES.morocco.caveat, /No Darija voice exists/);
  assert.doesNotMatch(PROFILES.morocco.caveat, /speaks Darija/);
});
