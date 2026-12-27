import test from 'node:test';
import assert from 'node:assert/strict';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';
import { classifyAnswer, branchPlan, voicemailLine, BRANCHES } from '../src/branch.js';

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
  sendDigits(digits) {
    this.digits = [...(this.digits ?? []), digits];
  }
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

function sessionFor(store, job, sink) {
  const llm = createMockLLM();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  return new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });
}

test('a person, a menu and a machine are told apart in three languages', () => {
  assert.equal(classifyAnswer({ firstPrompt: 'Chez Amine, good evening.' }), 'human');
  assert.equal(classifyAnswer({ firstPrompt: 'Welcome. For reservations press one, for support press two.' }), 'ivr');
  assert.equal(classifyAnswer({ firstPrompt: 'Bonjour, appuyez sur 1 pour les réservations.' }), 'ivr');
  assert.equal(classifyAnswer({ firstPrompt: 'مرحبا، اضغط 1 للحجز.' }), 'ivr');
  assert.equal(classifyAnswer({ firstPrompt: 'Hi, leave a message after the beep.' }), 'voicemail');
  assert.equal(classifyAnswer({ firstPrompt: 'Laissez un message après le bip.' }), 'voicemail');
  assert.equal(classifyAnswer({ answeredBy: 'machine_start' }), 'voicemail');
  assert.equal(classifyAnswer({ answeredBy: 'human' }), null, 'nothing said yet, no branch');
  assert.deepEqual(BRANCHES, ['human', 'ivr', 'voicemail']);
});

test('each branch has its own instruction and stop condition', () => {
  assert.match(branchPlan('ivr').instruction, /automated menu/);
  assert.match(branchPlan('ivr').stopWhen, /menu loops/);
  assert.match(branchPlan('voicemail').instruction, /Do not leave a booking/);
  assert.match(branchPlan('human').instruction, /A person answered/);
  assert.equal(branchPlan('ivr').maxMenus, 3);
});

test('a menu is recognised and the model is told how to behave', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const sink = new MemorySink();
  const session = sessionFor(store, job, sink);

  await session.start();
  await session.onPrompt('Welcome to Chez Amine. For reservations press one, for opening hours press two.');
  await session.turnChain;

  assert.equal(session.branch, 'ivr');
  assert.equal(store.get(job.id).branch, 'ivr');
  assert.ok(session.transcript.some((t) => t.role === 'system' && /branch: ivr/.test(t.text)));
  assert.ok(session.messages.some((m) => m.role === 'system' && /automated menu/.test(m.content)));
  assert.equal(session.finished, false, 'the call continues into the menu');
  await session.finish('test');
});

test('a voicemail ends the call instead of leaving a booking', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const sink = new MemorySink();
  const session = sessionFor(store, job, sink);

  await session.start();
  await session.onPrompt('Hi, you have reached Chez Amine. Leave a message after the beep.');
  await session.turnChain;

  assert.equal(session.branch, 'voicemail');
  assert.equal(session.finished, true);
  assert.match(sink.spoken(), /I reached a voicemail/);
  const result = store.get(job.id).result;
  assert.equal(result.outcome, 'voicemail');
  assert.equal(result.branch, 'voicemail');
  assert.equal(result.success, false);
});

test('a person keeps the normal plan and the result says which branch ran', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const sink = new MemorySink();
  const session = sessionFor(store, job, sink);

  await session.start();
  await session.onPrompt('Chez Amine, good evening.');
  await session.onPrompt('Two at eight on Friday? Yes, that works. And the name?');
  await session.onPrompt('Table for two, Friday eight pm, your reference is R four four seven one.');
  await session.turnChain;
  await session.onPrompt("Yes, that's right.");
  await session.turnChain;

  const result = store.get(job.id).result;
  assert.equal(session.branch, 'human');
  assert.equal(result.branch, 'human');
  assert.equal(result.outcome, 'confirmed');
});

test('the voicemail line exists in all three languages', () => {
  assert.match(voicemailLine('en'), /voicemail/);
  assert.match(voicemailLine('fr'), /messagerie/);
  assert.match(voicemailLine('ar'), /[\u0600-\u06FF]/);
});
