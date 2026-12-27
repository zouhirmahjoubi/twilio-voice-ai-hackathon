import test from 'node:test';
import assert from 'node:assert/strict';
import { createCounterparty, COUNTERPARTY_SCENARIOS } from '../src/counterparty.js';

test('the scripted restaurant offers an available time and asks for the name', () => {
  const host = createCounterparty({ scenario: 'receptionist' });
  const reply = host.respond('Hi, I would like a table for two at eight pm.');
  assert.match(reply.text, /works/);
  assert.match(reply.text, /name/i);
});

test('when the time is taken it offers another one', () => {
  const host = createCounterparty({ scenario: 'full' });
  const reply = host.respond('Could I book a table for two at eight pm?');
  assert.match(reply.text, /fully booked/);
  assert.match(reply.text, /18:30|6:30|Would that work/);
});

test('an angry owner refuses and hangs up', () => {
  const host = createCounterparty({ scenario: 'angry' });
  const reply = host.respond('Hi, this is an AI assistant calling for Zouhir.');
  assert.equal(reply.hangup, true);
  assert.match(reply.text, /robots|Don't call/i);
});

test('a voicemail greeting is a machine, not a person', () => {
  const host = createCounterparty({ scenario: 'voicemail' });
  assert.match(host.greeting, /leave a message/);
  assert.equal(host.respond('Hello?').hangup, false);
});

test('an IVR menu repeats until the agent presses a key', () => {
  const host = createCounterparty({ scenario: 'ivr' });
  const first = host.respond('Hello?');
  assert.match(first.text, /press one/i);
});

test('every scenario is constructible', () => {
  for (const scenario of COUNTERPARTY_SCENARIOS) {
    assert.ok(createCounterparty({ scenario }).greeting.length > 0);
  }
});
