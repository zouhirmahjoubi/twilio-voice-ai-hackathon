import test from 'node:test';
import assert from 'node:assert/strict';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';
import { findClaims, unsupportedClaims, readBackLine, speakDate, speakTime } from '../src/guardrails.js';
import { isAgreement, isDisagreement } from '../src/speech.js';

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

function buildJob(store, extra = {}) {
  const parsed = parseCallRequest({
    to: '+14155550123',
    objective: 'book_table',
    business: { name: 'Chez Amine' },
    details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
    ...extra,
  });
  assert.equal(parsed.ok, true);
  return store.create({ request: parsed.request, direction: 'outbound' });
}

test('prices, clock times and availability are found in a spoken line', () => {
  const claims = findClaims('It is 8 pm and the set menu is $35, and we have a table for you.');
  assert.deepEqual(claims.map((c) => c.kind).sort(), ['availability', 'price', 'time']);
});

test('a claim nobody made is flagged, a claim they made is not', () => {
  // A price the person said in words supports the same price in digits.
  assert.deepEqual(unsupportedClaims('The fee is 35 dollars.', { known: ['it is thirty five dollars'] }), []);
  assert.equal(unsupportedClaims('The fee is 35 dollars.', { known: ['we open at nine'] }).length, 1);
  // Availability before anyone has said anything is an invention. A time
  // written as a word is not caught as a clock claim; that is the documented
  // limit, and the availability claim still fails the check.
  const early = unsupportedClaims('We have a table at eight.', { known: ['hello?'] });
  assert.deepEqual(early.map((c) => c.kind), ['availability']);
  assert.equal(unsupportedClaims('We have a table at 8 pm.', { known: ['hello?'] }).length, 2);
  // Once the other side has said yes, reflecting it is fine.
  assert.deepEqual(unsupportedClaims('We have a table at eight.', { known: ['yes, eight pm is free'] }), []);
});

test('the read-back is spoken the way a person says a date and a time', () => {
  assert.equal(speakDate('2027-01-02'), 'January 2nd');
  assert.equal(speakTime('20:00'), '8 pm');
  assert.equal(speakTime('20:30'), '8:30 pm');
  const line = readBackLine({ date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir' });
  assert.match(line, /January 2nd, 8 pm, 2, Zouhir/);
  assert.match(line, /Have I got that right\?/);
});

test('agreement and correction are told apart', () => {
  assert.equal(isAgreement("Yes, that's right."), true);
  assert.equal(isAgreement('نعم'), true);
  assert.equal(isDisagreement('No, make it three people.'), true);
  assert.equal(isAgreement('Could you repeat the time?'), false);
});

test('a model that invents a price is corrected and the result says so', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  // A model that answers with a price nobody gave it.
  const llm = {
    model: 'inventing-model',
    usage: {},
    async stream({ onToken }) {
      const text = 'The set menu is 90 dollars each.';
      onToken(text);
      return { text, toolCalls: [], usage: {} };
    },
    async complete() {
      return { text: JSON.stringify({ outcome: 'incomplete', success: false, summary: 'No price was confirmed.' }), toolCalls: [] };
    },
  };
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  await session.onPrompt('Chez Amine, good evening.');
  await session.turnChain;

  assert.match(sink.spoken(), /let me not guess on that/i);
  assert.ok(session.guardrails.some((claim) => claim.kind === 'price'));

  await session.finish('test');
  const result = store.get(job.id).result;
  assert.equal(result.guardrails[0].kind, 'price');
  assert.equal(result.outcome, 'incomplete');
});

test('a correction during the read-back keeps the call going', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  let finished = null;
  const agent = createOutboundAgent({
    job,
    llm,
    config,
    onFinished: async (result) => {
      finished = result;
    },
    logger: quiet,
  });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  await session.onPrompt('Chez Amine, good evening.');
  await session.onPrompt('Two at eight on Friday? Yes, that works. And the name?');
  await session.onPrompt('Table for two, Friday eight pm, your reference is R four four seven one.');
  await session.turnChain;
  assert.equal(session.awaitingReadBack, true);

  await session.onPrompt('No, make it four people.');
  await session.turnChain;
  assert.equal(session.finished, false, 'a correction must not end the call');
  assert.ok(session.transcript.some((turn) => turn.role === 'system' && /corrected the read-back/.test(turn.text)));
  // The agent reads it back again rather than closing on a correction.
  assert.equal(session.awaitingReadBack, true);
  assert.equal(finished, null, 'nothing is reported as booked while the arrangement is being corrected');

  await session.finish('test');
});
