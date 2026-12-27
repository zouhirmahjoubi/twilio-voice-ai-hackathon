import test from 'node:test';
import assert from 'node:assert/strict';

import { negotiationPlan, negotiationRules, negotiationCheck, askedAbout, DEFAULT_POLICY } from '../src/negotiation.js';
import { parseCallRequest } from '../src/result.js';
import { outboundSystemPrompt } from '../src/agents/prompts.js';

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

test('a policy turns topics on individually', () => {
  assert.equal(negotiationPlan({}), null, 'nothing asked for, nothing to do');
  assert.deepEqual(negotiationPlan({ negotiation: true }), { ...DEFAULT_POLICY, ask_for: null });
  const partial = negotiationPlan({ negotiation: { cheapest_slot: false, cancellation_policy: true } });
  assert.equal(partial.cheapest_slot, false);
  assert.equal(partial.cancellation_policy, true);
  assert.equal(partial.written_confirmation, false);

  const person = negotiationPlan({ askFor: 'service manager' });
  assert.equal(person.ask_for, 'service manager');
  assert.equal(person.cheapest_slot, false, 'asking for a person does not enable the other rules');
});

test('the policy reaches the prompt', () => {
  const request = parseCallRequest({ ...booking, negotiation: true, details: { ...booking.details, ask_for: 'service manager' } }).request;
  assert.equal(request.negotiation.ask_for, 'service manager');
  const prompt = outboundSystemPrompt({ request, today: '2026-12-27', language: { instruction: 'Speak English.' } });
  assert.match(prompt, /ASK, DO NOT JUST ACCEPT/);
  assert.match(prompt, /Ask for the service manager first/);
  assert.match(prompt, /cheaper or earlier option/);
  assert.match(prompt, /cancellation policy/);
  assert.doesNotMatch(prompt, /send the confirmation in writing/, 'not asked for, not in the prompt');
});

test('the transcript is checked for what was actually asked', () => {
  const transcript = [
    { role: 'agent', text: 'Is there a cheaper option, maybe earlier in the evening?' },
    { role: 'person', text: 'We have nine fifteen, same price.' },
    { role: 'agent', text: 'And what is your cancellation policy?' },
    { role: 'person', text: 'Cancel up to two hours before, no charge.' },
  ];
  const plan = negotiationPlan({ negotiation: { cheapest_slot: true, cancellation_policy: true, written_confirmation: true } });
  const check = negotiationCheck(transcript, plan);
  assert.deepEqual(check.asked, ['cheapest_slot', 'cancellation_policy']);
  assert.deepEqual(check.missing, ['written_confirmation']);
  assert.equal(askedAbout(transcript, 'cancellation_policy'), true);
  assert.equal(askedAbout(transcript, 'written_confirmation'), false);
  assert.equal(negotiationCheck(transcript, null), null);
});

test('asking for the right person is checked too', () => {
  const transcript = [{ role: 'agent', text: 'Could I speak to the service manager, please?' }];
  const check = negotiationCheck(transcript, negotiationPlan({ askFor: 'service manager' }));
  assert.equal(check.asked_for_person, true);
  assert.deepEqual(check.wanted, []);
});

test('rules render nothing when there is no policy', () => {
  assert.equal(negotiationRules(null), '');
  assert.match(negotiationRules(negotiationPlan({ negotiation: true })), /ASK, DO NOT JUST ACCEPT/);
});
