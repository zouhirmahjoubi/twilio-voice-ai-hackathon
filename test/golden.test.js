import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { normalizeResult } from '../src/result.js';

/**
 * Golden transcripts.
 *
 * Twenty saved conversations, each with the result the pipeline must produce
 * from it. Nothing here calls a model: the input is the transcript and the raw
 * extraction, and what is asserted is the shape the API promises. A prompt edit
 * cannot break these; a change to the result pipeline, the contract or the
 * audit will, loudly, which is the point.
 */
const golden = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'golden-calls.json'), 'utf8'));

for (const item of golden) {
  test(`golden: ${item.name}`, () => {
    const result = normalizeResult(item.raw, {
      callId: `call_${item.name}`,
      seconds: item.seconds ?? 60,
      direction: 'outbound',
      objective: item.request?.objective ?? null,
      language: item.request?.language ?? 'en',
      transcript: item.transcript,
      request: item.request,
    });

    assert.equal(result.outcome, item.expect.outcome, 'outcome');
    assert.equal(result.success, item.expect.success, 'success');
    for (const [field, value] of Object.entries(item.expect.confirmation ?? {})) {
      assert.equal(result.confirmation[field], value, `confirmation.${field}`);
    }
    for (const field of item.expect.blanked ?? []) {
      assert.equal(result.confirmation[field], null, `${field} should have been blanked`);
      assert.ok(result.audit.blanked.some((entry) => entry.field === field), `${field} should be in audit.blanked`);
    }
    if (item.expect.needs_human_check) {
      assert.deepEqual([...result.needs_human_check].sort(), [...item.expect.needs_human_check].sort());
    }
    assert.ok(typeof result.badge === 'string');
    assert.ok(result.audit);
    assert.ok(Array.isArray(result.transcript));
  });
}

test('the golden file covers the outcomes that matter', () => {
  const outcomes = new Set(golden.map((item) => item.expect.outcome));
  for (const outcome of ['confirmed', 'alternative_offered', 'declined', 'voicemail', 'no_answer', 'wrong_number', 'needs_approval']) {
    assert.ok(outcomes.has(outcome), `no golden case for ${outcome}`);
  }
  assert.ok(golden.length >= 12, 'the suite is too thin to catch drift');
});
