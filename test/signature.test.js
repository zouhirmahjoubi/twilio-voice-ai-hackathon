import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature, isValidSignature } from '../src/signature.js';

test('a signature verifies against itself and rejects tampering', () => {
  const authToken = 'test_token';
  const url = 'https://example.com/ws';
  const signature = computeSignature(authToken, url, {});
  assert.equal(isValidSignature({ authToken, signature, url }), true);
  assert.equal(isValidSignature({ authToken, signature, url: 'https://evil.example/ws' }), false);
  assert.equal(isValidSignature({ authToken: 'other', signature, url }), false);
  assert.equal(isValidSignature({ authToken, signature: undefined, url }), false);
});

test('POST parameters are sorted into the signature', () => {
  const a = computeSignature('t', 'https://example.com/hook', { b: '2', a: '1' });
  const b = computeSignature('t', 'https://example.com/hook', { a: '1', b: '2' });
  assert.equal(a, b);
});
