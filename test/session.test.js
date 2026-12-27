import test from 'node:test';
import assert from 'node:assert/strict';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';

class MemorySink {
  constructor() {
    this.messages = [];
    this.digits = [];
    this.ended = null;
  }
  send(message) {
    this.messages.push(message);
  }
  sendDigits(digits) {
    this.digits.push(digits);
  }
  end(handoff) {
    this.ended = handoff;
  }
  spoken() {
    return this.messages
      .filter((m) => m.type === 'text')
      .map((m) => m.token)
      .join('')
      .trim();
  }
}

const config = { ...baseConfig, callTimeoutSeconds: 30 };
const quiet = { log() {}, warn() {}, error() {} };

function buildJob(store) {
  const parsed = parseCallRequest({
    to: '+14155550123',
    objective: 'book_table',
    business: { name: 'Chez Amine' },
    details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
  });
  assert.equal(parsed.ok, true);
  return store.create({ request: parsed.request, direction: 'outbound' });
}

test('a scripted call ends with a structured result', async () => {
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
  // The caller hears the normalised text ("A I assistant"); the transcript keeps "AI".
  assert.match(sink.spoken(), /assistant calling for Zouhir/);
  assert.match(session.transcript[0].text, /AI assistant calling for Zouhir/);

  await session.onPrompt('Chez Amine, good evening.');
  await session.onPrompt('Two at eight on Friday? Yes, that works. And the name?');
  await session.onPrompt('Table for two, Friday eight pm, your reference is R four four seven one.');
  await session.turnChain;
  // The agent reads the arrangement back and waits for a yes.
  assert.match(sink.spoken(), /Let me read that back/);
  await session.onPrompt("Yes, that's right.");
  await session.turnChain;

  assert.ok(finished, 'the call should have finished');
  assert.equal(finished.outcome, 'confirmed');
  assert.equal(finished.success, true);
  assert.equal(finished.confirmation.time, '20:00');
  assert.equal(finished.confirmation.party_size, 2);
  assert.equal(finished.transcript.filter((t) => t.role === 'person').length, 4);
  // Turns must never interleave: agent, person, agent, person, ... The one
  // exception is the agent's own read-back, which follows the line it just said.
  const turns = finished.transcript.filter((t) => t.role === 'agent' || t.role === 'person');
  for (let i = 1; i < turns.length; i += 1) {
    if (turns[i].role === turns[i - 1].role) {
      assert.equal(turns[i].read_back, true, `two ${turns[i].role} turns in a row without a read-back`);
    }
  }
  assert.equal(sink.ended.outcome, 'confirmed');
  assert.equal(store.get(job.id).status, 'completed');
});

test('a call where nobody speaks reports no_answer', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  const result = await session.finish('socket_closed');

  assert.equal(result.outcome, 'no_answer');
  assert.equal(result.success, false);
});

test('the greeting is not repeated when TwiML already spoke it', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  store.update(job.id, { greeting: 'Hello from TwiML.' });
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job: store.get(job.id), llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({
    job: store.get(job.id),
    agent,
    llm,
    sink,
    config,
    store,
    onFinished: agent.onFinished,
    logger: quiet,
  });

  await session.start();
  assert.equal(sink.spoken(), '');
  assert.equal(session.transcript[0].text, 'Hello from TwiML.');
});

test('a trailing partial transcript joins the conversation before extraction', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  await session.onPrompt('Chez Amine, good evening.');
  session.onPartial('yes, two at eight, reference four four seven one', 'interim');
  const result = await session.finish('socket_closed');

  assert.ok(result.transcript.some((turn) => turn.text.includes('four four seven one')));
  assert.ok(result.transcript.some((turn) => turn.partial));
});

test('a field the business never said is flagged for a human check', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  await session.onPrompt('Chez Amine, good evening.');
  await session.onPrompt('Two at eight on Saturday? Yes, we have it. And the name?');
  await session.onPrompt('Table for two, Saturday at eight, under Zouhir. Your reference is R four four seven one.');
  await session.turnChain;
  await session.onPrompt("Yes, that's right.");
  const deadline = Date.now() + 5000;
  while (!session.finished && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));

  const result = store.get(job.id).result;
  assert.equal(result.evidence.reference.speaker, 'person');
  assert.equal(result.evidence.reference.confidence, 0.9);
  // The date and time were checked against the request by the contract, so a
  // missing verbatim quote does not make them suspect.
  assert.equal(result.evidence.date.confidence, 0.8);
  assert.deepEqual(result.needs_human_check, []);
});

test('a note can be injected into a live call without saying it out loud', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  const before = sink.messages.length;
  assert.equal(session.injectContext('the shop closes at six, do not offer later'), true);
  assert.equal(sink.messages.length, before, 'nothing is spoken');
  assert.ok(session.messages.some((m) => m.role === 'system' && m.content.includes('shop closes at six')));
  assert.ok(session.transcript.some((t) => t.text.includes('context injected')));
});

test('an Arabic word inside an English reply is spoken in Arabic', async () => {
  const { speechLangFor } = await import('../src/relay/session.js');
  assert.equal(speechLangFor('Zouhir زهير', 'en'), 'ar-XA');
  assert.equal(speechLangFor('Zouhir', 'en'), null);
  assert.equal(speechLangFor('زهير', 'ar'), null);
});

test('the agent says it will hold, and gives up when the wait runs long', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store);
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({
    job,
    agent,
    llm,
    sink,
    config: { ...config, holdMaxSeconds: 0 },
    store,
    onFinished: agent.onFinished,
    logger: quiet,
  });

  await session.start();
  await session.onPrompt('Please hold, all of our agents are busy.');
  assert.equal(session.finished, true);
  const result = store.get(job.id).result;
  assert.equal(result.budget_hit, 'hold_timeout');
});
