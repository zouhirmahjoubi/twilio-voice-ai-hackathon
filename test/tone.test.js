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
