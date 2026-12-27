import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCallRequest, normalizeResult, parseJsonLoose } from '../src/result.js';

const valid = {
  to: '+1 (415) 555-0123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

test('accepts a complete booking request and normalises the number', () => {
  const parsed = parseCallRequest(valid);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.request.to, '+14155550123');
  assert.equal(parsed.request.constraints.accept_alternative_time, true);
});

test('refuses a number that is not E.164', () => {
  const parsed = parseCallRequest({ ...valid, to: '06 12 34 56 78' });
  assert.equal(parsed.ok, false);
  assert.match(parsed.errors[0], /E\.164/);
});

test('refuses an unsupported objective', () => {
  const parsed = parseCallRequest({ ...valid, objective: 'order_pizza' });
  assert.equal(parsed.ok, false);
  assert.match(parsed.errors.join(' '), /Unsupported objective/);
});

test('requires the booking details', () => {
  const parsed = parseCallRequest({ ...valid, details: { name: 'Zouhir' } });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.errors.length, 3);
});

test('success is derived from the outcome, not from the model', () => {
  const result = normalizeResult(
    { outcome: 'declined', success: true, summary: 'They said no.' },
    { callId: 'call_x', seconds: 30, direction: 'outbound' },
  );
  assert.equal(result.success, false);
  assert.equal(result.outcome, 'declined');
});

test('a confirmed booking fills a summary and a cost estimate', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', time: '20:00', party_size: 2, reference: 'R4471' },
    { callId: 'call_x', seconds: 120, direction: 'outbound', usage: { prompt_tokens: 1000, completion_tokens: 200 } },
  );
  assert.equal(result.success, true);
  assert.match(result.summary, /reference R4471/);
  assert.equal(result.cost.minutes, 2);
  assert.ok(result.cost.total_usd > 0.15);
});

test('parseJsonLoose survives code fences and prose', () => {
  const parsed = parseJsonLoose('Sure. Here you go:\n```json\n{"outcome":"confirmed"}\n```\nDone.');
  assert.equal(parsed.outcome, 'confirmed');
  assert.equal(parseJsonLoose('no json here'), null);
});

test('accepts the supported languages and refuses the rest', () => {
  assert.equal(parseCallRequest({ ...valid, language: 'ar' }).request.language, 'ar');
  assert.equal(parseCallRequest({ ...valid, language: 'FR' }).request.language, 'fr');
  assert.equal(parseCallRequest({ ...valid }).request.language, 'en');
  const bad = parseCallRequest({ ...valid, language: 'es' });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(' '), /Unsupported language/);
});

test('an Arabic booking comes back in Arabic, not transliterated', () => {
  const result = normalizeResult(
    {
      outcome: 'confirmed',
      reference: 'R-٤٤٧١',
      date: '2027-01-02',
      time: '20:00',
      party_size: 2,
      name: 'زهير',
      summary: 'تم تأكيد حجز طاولة لشخصين.',
    },
    { callId: 'call_ar', seconds: 60, direction: 'outbound', language: 'ar' },
  );
  assert.equal(result.language, 'ar');
  assert.equal(result.confirmation.name, 'زهير');
  // The digits are deliberately normalised to ASCII so an agent can quote the
  // reference back; the letters keep their own script.
  assert.equal(result.confirmation.reference, 'R-4471');
  assert.match(result.summary, /تم تأكيد/);
});

test('an Arabic result never comes back with an English summary', () => {
  const result = normalizeResult(
    {
      outcome: 'confirmed',
      time: '20:00',
      date: '2027-01-02',
      party_size: 2,
      name: 'زهير',
      reference: '4471',
      summary: 'Confirmed 2 people at 8 pm, reference 4471.',
    },
    { callId: 'call_ar2', seconds: 60, language: 'ar' },
  );
  assert.match(result.summary, /[\u0600-\u06FF]/);
  assert.match(result.summary, /زهير/);
});

test('a reference spoken as Arabic number words becomes digits', () => {
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'أربعة أربعة سبعة واحد', time: '20:00', party_size: 2, name: 'زهير' },
    { callId: 'call_ref', seconds: 40, language: 'ar' },
  );
  assert.equal(result.confirmation.reference, '4471');
  assert.equal(normalizeResult({ outcome: 'confirmed', reference: '٤٤٧١' }, { callId: 'x' }).confirmation.reference, '4471');
});

test('a budget is parsed and never negative', () => {
  const parsed = parseCallRequest({ ...valid, budget: { max_minutes: 4, max_attempts: '2', max_dtmf_presses: -1 } });
  assert.equal(parsed.request.budget.max_minutes, 4);
  assert.equal(parsed.request.budget.max_attempts, 2);
  assert.equal(parsed.request.budget.max_dtmf_presses, null);
});

test('every extracted field points at the sentence it came from', () => {
  const transcript = [
    { role: 'agent', text: 'Could I book a table for two at eight pm under Zouhir?' },
    { role: 'person', text: 'Two at eight works. And the name?' },
    { role: 'person', text: 'Table for two, your reference is R 4471.' },
  ];
  const result = normalizeResult(
    { outcome: 'confirmed', reference: 'R 4471', time: '20:00', party_size: 2, name: 'Zouhir' },
    { callId: 'call_ev', seconds: 30, transcript },
  );
  assert.equal(result.evidence.reference.turn_index, 2);
  assert.equal(result.evidence.reference.speaker, 'person');
  assert.match(result.evidence.reference.quote, /R 4471/);
  // The agent said the name, the person never did: still evidence, weaker.
  assert.equal(result.evidence.name.speaker, 'agent');
});

test('times and dates are normalised into one shape', async () => {
  const { normalizeTime, normalizeDate } = await import('../src/result.js');
  assert.equal(normalizeTime('8 pm'), '20:00');
  assert.equal(normalizeTime('8:30 pm'), '20:30');
  assert.equal(normalizeTime('20h00'), '20:00');
  assert.equal(normalizeTime('9'), '09:00');
  assert.equal(normalizeDate('02/01/2027'), '2027-01-02');
  assert.equal(normalizeDate('2027-01-02'), '2027-01-02');
});
