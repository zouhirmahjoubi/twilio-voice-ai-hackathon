import test from 'node:test';
import assert from 'node:assert/strict';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';
import { findPrice, checkCommitment, approvalLine } from '../src/approval.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = { ...baseConfig, callTimeoutSeconds: 30 };

class MemorySink {
  constructor() {
    this.messages = [];
    this.ended = null;
  }
  send(message) {
    this.messages.push(message);
  }
  sendDigits() {}
  end(handoff) {
    this.ended = handoff;
  }
  spoken() {
    return this.messages.filter((m) => m.type === 'text').map((m) => m.token).join('').trim();
  }
}

const question = {
  to: '+14155550123',
  objective: 'ask_question',
  business: { name: 'Garage Atlas' },
  details: { question: 'How much is a diagnostic?' },
};

test('prices are read in symbols and words', () => {
  assert.deepEqual(findPrice('the deposit is 35 dollars').amount, 35);
  assert.equal(findPrice('€20').currency, 'EUR');
  assert.equal(findPrice('150 dh').currency, 'MAD');
  assert.equal(findPrice('no price here'), null);
});

test('a limit blocks a higher price and lets a lower one through', () => {
  const limit = { amount: 20, currency: 'USD' };
  assert.equal(checkCommitment('it is 35 dollars', { maxPrice: limit }).blocked, true);
  assert.equal(checkCommitment('it is 15 dollars', { maxPrice: limit }).blocked, false);
  assert.equal(checkCommitment('it is 35 dollars', { maxPrice: null }).blocked, false, 'no limit, no block');
  const mismatch = checkCommitment('it is 20 euros', { maxPrice: limit });
  assert.equal(mismatch.blocked, true);
  assert.match(mismatch.reason, /EUR/);
});

test('the limit is validated on the request', () => {
  assert.equal(parseCallRequest({ ...question, constraints: { max_price: { amount: 20, currency: 'usd' } } }).request.constraints.max_price.currency, 'USD');
  assert.equal(parseCallRequest({ ...question, constraints: { max_price: { amount: -1 } } }).ok, false);
  assert.equal(parseCallRequest({ ...question, constraints: { max_price: { amount: 20, currency: 'dollars' } } }).ok, false);
});

test('a price above the limit ends the call with nothing agreed', async () => {
  const store = createStore({ dataDir: null });
  const parsed = parseCallRequest({ ...question, constraints: { max_price: { amount: 20, currency: 'USD' } } });
  const job = store.create({ request: parsed.request, direction: 'outbound' });
  const llm = createMockLLM();
  const sink = new MemorySink();
  let finished = null;
  const agent = createOutboundAgent({ job, llm, config, onFinished: async (result) => { finished = result; }, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  assert.match(agent.systemPrompt, /at most 20 USD/);
  assert.match(agent.systemPrompt, /needs_approval/);

  await session.onPrompt('Garage Atlas, bonjour.');
  await session.onPrompt('A diagnostic is 35 dollars.');

  assert.ok(finished, 'the call finished');
  assert.equal(finished.outcome, 'needs_approval');
  assert.equal(finished.success, false);
  assert.equal(finished.approval_required.price.amount, 35);
  assert.equal(finished.approval_required.limit.amount, 20);
  assert.match(finished.approval_required.reason, /above the 20 USD limit/);
  assert.match(sink.spoken(), /confirm that amount with the person I am calling for/);
  assert.ok(session.transcript.some((t) => t.role === 'system' && /approval needed/.test(t.text)));
});

test('the approval line exists in all three languages', () => {
  assert.match(approvalLine('en'), /call you back/);
  assert.match(approvalLine('fr'), /rappelle/);
  assert.match(approvalLine('ar'), /[\u0600-\u06FF]/);
});
