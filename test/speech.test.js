import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeForSpeech, normalizeToken } from '../src/speech.js';
import { decisionForError } from '../src/errors.js';

test('money, percentages and acronyms are written the way they are spoken', () => {
  assert.equal(normalizeForSpeech('$180.50'), '180 dollars and 50 cents');
  assert.equal(normalizeForSpeech('$20'), '20 dollars');
  assert.equal(normalizeForSpeech('3.5%'), '3.5 percent');
  assert.equal(normalizeForSpeech('see HTTP docs'), 'see H T T P docs');
  assert.equal(normalizeForSpeech('mail bob@example.com'), 'mail bob at example dot com');
});

test('markdown never reaches the voice', () => {
  assert.equal(normalizeForSpeech('**Saturday** is fine'), 'Saturday is fine');
  assert.equal(normalizeToken('*Sat'), 'Sat');
});

test('relay error codes turn into decisions', () => {
  assert.equal(decisionForError('Invalid TwiML, code: 64101, type: x').decision, 'do_not_retry');
  assert.equal(decisionForError('code: 64109 concurrency').decision, 'queue');
  assert.equal(decisionForError('code: 64114 asr').decision, 'retry_with_backoff');
  assert.equal(decisionForError('something else').decision, 'unknown');
});

test('a closing line ends the call, in any of the three languages', async () => {
  const { isFarewell } = await import('../src/speech.js');
  assert.equal(isFarewell('Perfect, thank you very much. Goodbye.'), true);
  assert.equal(isFarewell('شكراً جزيلاً، إلى اللقاء.'), true);
  assert.equal(isFarewell('Merci beaucoup, au revoir.'), true);
  assert.equal(isFarewell('Two at eight works. And the name?'), false);
});

test('hold music is recognised in three languages', async () => {
  const { isHoldPhrase } = await import('../src/speech.js');
  assert.equal(isHoldPhrase('Please hold, all of our agents are busy.'), true);
  assert.equal(isHoldPhrase('الرجاء الانتظار'), true);
  assert.equal(isHoldPhrase('Two at eight works.'), false);
});
