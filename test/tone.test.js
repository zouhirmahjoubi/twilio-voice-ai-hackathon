import test from 'node:test';
import assert from 'node:assert/strict';

import { toneProfile, TONES } from '../src/tone.js';
import { parsePronunciation, applyPronunciation, pronunciationRules } from '../src/pronounce.js';
import { parseCallRequest } from '../src/result.js';
import { outboundSystemPrompt } from '../src/agents/prompts.js';

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

test('three tones, each with its own rule', () => {
  assert.deepEqual(TONES, ['terse', 'warm', 'formal']);
  assert.match(toneProfile('terse').instruction, /brief/i);
  assert.match(toneProfile('formal').instruction, /formal/i);
  assert.equal(toneProfile('nonsense').name, 'warm', 'unknown tones fall back to warm');
});

test('the tone reaches the prompt', () => {
  const terse = parseCallRequest({ ...booking, tone: 'terse' }).request;
  const formal = parseCallRequest({ ...booking, tone: 'formal' }).request;
  const tersePrompt = outboundSystemPrompt({ request: terse, today: '2026-12-27', language: { instruction: 'Speak English.' } });
  const formalPrompt = outboundSystemPrompt({ request: formal, today: '2026-12-27', language: { instruction: 'Speak English.' } });
  assert.match(tersePrompt, /Tone: Be brief/);
  assert.match(formalPrompt, /Tone: Be formal/);
});

test('an unknown tone is rejected, not guessed', () => {
  const parsed = parseCallRequest({ ...booking, tone: 'shouty' });
  assert.equal(parsed.ok, false);
  assert.match(parsed.errors.join(' '), /Unsupported tone/);
});

test('the pronunciation dictionary is validated and used', () => {
  assert.equal(parsePronunciation(null).ok, true);
  assert.equal(parsePronunciation({ 'Chez Amine': 'shay ah-meen' }).ok, true);
  assert.equal(parsePronunciation({ 'Chez Amine': '' }).ok, false);
  assert.equal(parsePronunciation('nope').ok, false);

  assert.equal(applyPronunciation('Chez Amine, good evening.', { 'Chez Amine': 'shay ah-meen' }), 'shay ah-meen, good evening.');
  assert.equal(applyPronunciation('chez amine again', { 'Chez Amine': 'shay ah-meen' }), 'shay ah-meen again');
  assert.equal(applyPronunciation('nowhere', { where: 'wear' }), 'nowhere', 'whole words only');

  const request = parseCallRequest({ ...booking, pronounce: { 'Chez Amine': 'shay ah-meen' } }).request;
  assert.deepEqual(request.pronounce, { 'Chez Amine': 'shay ah-meen' });
  const prompt = outboundSystemPrompt({ request, today: '2026-12-27', language: { instruction: 'Speak English.' } });
  assert.match(prompt, /Say "Chez Amine" as "shay ah-meen"/);
  assert.match(pronunciationRules({}), /^$/);
});

test('the agent can choose to say nothing', async () => {
  const { createStore } = await import('../src/store.js');
  const { createOutboundAgent } = await import('../src/agents/outbound.js');
  const { CallSession } = await import('../src/relay/session.js');
  const { config } = await import('../src/config.js');

  const store = createStore({ dataDir: null });
  const request = parseCallRequest(booking).request;
  const job = store.create({ request, direction: 'outbound' });
  const spoken = [];
  const sink = { send: (m) => spoken.push(m), sendDigits() {}, end() {} };
  const llm = {
    model: 'silent-model',
    usage: {},
    async stream() {
      return { text: '', toolCalls: [{ id: 't1', name: 'stay_silent', arguments: '{}' }], usage: {} };
    },
    async complete() {
      return { text: JSON.stringify({ outcome: 'incomplete', success: false }), toolCalls: [] };
    },
  };
  const quiet = { log() {}, warn() {}, error() {} };
  const agent = createOutboundAgent({ job, llm, config: { ...config, callTimeoutSeconds: 30 }, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config: { ...config, callTimeoutSeconds: 30 }, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  const before = spoken.filter((m) => m.type === 'text').length;
  await session.onPrompt('Hmm, let me think for a second.');
  await session.turnChain;
  assert.equal(spoken.filter((m) => m.type === 'text').length, before, 'nothing new was spoken');
  assert.ok(session.transcript.some((t) => t.role === 'system' && /stayed silent/.test(t.text)));
  assert.ok(agent.tools.some((tool) => tool.function.name === 'stay_silent'));
  await session.finish('test');
});
