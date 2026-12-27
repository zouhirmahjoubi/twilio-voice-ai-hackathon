import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeResult } from '../src/result.js';
import { auditResult } from '../src/audit.js';

const request = {
  objective: 'book_table',
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

const transcript = [
  { role: 'agent', text: 'I would like to book a table for two on Saturday at eight pm, under Zouhir.' },
  { role: 'person', text: 'Two at eight on Saturday? Yes, we have it. Your reference is R four four seven one.' },
];

test('a reference nobody said is removed, and a confirmed booking stops being confirmed', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'R-9999', date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir' },
    { callId: 'c1', seconds: 60, transcript, request, direction: 'outbound' },
  );
  assert.equal(result.confirmation.reference, null, 'the invented reference is gone');
  assert.equal(result.audit.blanked.length, 1);
  assert.equal(result.audit.blanked[0].field, 'reference');
  assert.equal(result.audit.hallucination_rate, 0.2);
  // The booking itself still stands: the date and time were said on the call.
  assert.equal(result.success, true);
  assert.equal(result.audit.downgraded, undefined);
});

test('a reference the person said is kept', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'R-4471', date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir' },
    { callId: 'c2', seconds: 60, transcript, request, direction: 'outbound' },
  );
  assert.equal(result.confirmation.reference, 'R-4471');
  assert.equal(result.success, true);
  assert.deepEqual(result.audit.blanked, []);
  assert.equal(result.audit.hallucination_rate, 0);
});

test('fields the request already contained are kept even without a quote', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir' },
    { callId: 'c3', seconds: 60, transcript, request, direction: 'outbound' },
  );
  assert.equal(result.confirmation.time, '20:00');
  assert.equal(result.confirmation.party_size, 2);
  assert.equal(result.audit.checked, 4);
});

test('a different time the business offered is not blanked when they said it', () => {
  const offered = [
    { role: 'agent', text: 'Do you have a table for two at eight?' },
    { role: 'person', text: 'Eight is full, but we can do nine fifteen.' },
  ];
  const result = normalizeResult(
    { outcome: 'alternative_offered', time: '21:15', date: '2027-01-02', party_size: 2 },
    { callId: 'c4', seconds: 60, transcript: offered, request, direction: 'outbound' },
  );
  assert.equal(result.confirmation.time, '21:15');
  assert.deepEqual(result.audit.blanked, []);
  assert.deepEqual(result.audit.not_checked, ['date', 'time']);
});

test('with nothing said there is nothing to check, and the audit says so', () => {
  const result = auditResult({ confirmation: { reference: 'R-1' }, objective: 'book_table', success: true }, { transcript: [] });
  assert.equal(result.confirmation.reference, 'R-1');
  assert.equal(result.audit.skipped, 'no transcript to check against');
  assert.equal(result.audit.hallucination_rate, 0);
});

test('a confirmed booking whose time nobody said is downgraded', () => {
  const vague = [
    { role: 'agent', text: 'Could I book a table for two?' },
    { role: 'person', text: 'Let me see. Yes, I can fit you in.' },
  ];
  const result = normalizeResult(
    { outcome: 'confirmed', time: '19:00', date: '2027-03-05', party_size: 2 },
    { callId: 'c5', seconds: 60, transcript: vague, objective: 'book_table', request: { objective: 'book_table', details: {} }, direction: 'outbound' },
  );
  assert.equal(result.confirmation.time, null);
  assert.equal(result.confirmation.date, null);
  assert.equal(result.success, false);
  assert.match(result.audit.downgraded, /lost its date and time/);
});

test('the badge says how long, how much and how fast', async () => {
  const { badgeFor } = await import('../src/result.js');
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'R-4471', date: '2027-01-02', time: '20:00', party_size: 2, name: 'Zouhir' },
    { callId: 'c6', seconds: 134, transcript, request, direction: 'outbound', latency: { turns: 3, first_token_p50_ms: 720, first_token_p90_ms: 1100 } },
  );
  assert.match(result.badge, /^2 m 14 s · \$0\.\d+ · p50 response 0\.72 s$/);
  assert.equal(badgeFor({ duration_seconds: 0, cost: null, latency: null }), '');
});
