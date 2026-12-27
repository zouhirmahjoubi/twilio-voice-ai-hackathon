import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { RECIPES, getRecipe, applyRecipe, listRecipes } from '../src/recipes.js';
import { parseCallRequest } from '../src/result.js';
import { compilePlan } from '../src/plan.js';
import { languageProfile } from '../src/languages.js';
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

test('there are six recipes, each with an objective and a stop rule', () => {
  assert.deepEqual(Object.keys(RECIPES).sort(), ['availability', 'book_slot', 'cancel_booking', 'chase_delivery', 'opening_hours', 'price_quote']);
  for (const recipe of Object.values(RECIPES)) {
    assert.ok(recipe.description);
    assert.ok(['book_table', 'ask_question'].includes(recipe.objective));
    assert.ok(recipe.stopWhen);
  }
  assert.equal(listRecipes().length, 6);
  assert.ok(listRecipes()[0].stop_when);
});

test('a recipe fills only what the caller left out', () => {
  const expanded = applyRecipe({ recipe: 'price_quote', to: '+14155550123', details: { question: 'How much is a full service?' } });
  assert.equal(expanded.ok, true);
  assert.equal(expanded.body.objective, 'ask_question');
  assert.equal(expanded.body.details.question, 'How much is a full service?', 'the caller wins');
  assert.equal(expanded.body.must_ask.length, 3);

  const own = applyRecipe({ recipe: 'price_quote', to: '+1', must_ask: ['Just the price'] });
  assert.deepEqual(own.body.must_ask, ['Just the price']);

  const unknown = applyRecipe({ recipe: 'teleport' });
  assert.equal(unknown.ok, false);
  assert.match(unknown.errors[0], /Unknown recipe/);

  assert.equal(getRecipe('BOOK_SLOT').name, 'book_slot');
  assert.equal(applyRecipe({ to: '+1' }).body.recipe, undefined);
});

test('a recipe compiles into a plan with its questions in it', () => {
  const expanded = applyRecipe({ recipe: 'cancel_booking', to: '+14155550123', business: { name: 'Garage Atlas' } });
  const parsed = parseCallRequest(expanded.body);
  assert.equal(parsed.ok, true);
  const plan = compilePlan({ request: parsed.request, today: '2026-12-27', language: languageProfile('en') });
  assert.match(plan.systemPrompt, /I need to cancel a booking/);
  assert.match(plan.systemPrompt, /Whether the booking is cancelled/);
  assert.match(plan.stopCondition, /the cancellation is confirmed or refused/);
});

test('the API lists the recipes and accepts one on a call and on a plan', async () => {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const list = await fetch(`http://127.0.0.1:${port}/api/recipes`).then((r) => r.json());
    assert.equal(list.count, 6);

    const planned = await fetch(`http://127.0.0.1:${port}/api/plan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipe: 'opening_hours', to: '+14155550123', business: { name: 'Chez Amine' } }),
    }).then((r) => r.json());
    assert.equal(planned.plan.objective, 'ask_question');
    assert.match(planned.plan.opening, /quick question/);

    const created = await fetch(`http://127.0.0.1:${port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipe: 'book_slot', to: '+14155550123', business: { name: 'Chez Amine' }, details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' } }),
    }).then((r) => r.json());
    assert.ok(created.call_id);
    const job = store.get(created.call_id);
    assert.equal(job.request.objective, 'book_table');
    assert.ok(job.request.must_ask.length >= 3);

    const bad = await fetch(`http://127.0.0.1:${port}/api/calls`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipe: 'teleport', to: '+14155550123' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
