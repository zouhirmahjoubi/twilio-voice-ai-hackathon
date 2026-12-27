import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { askRequester } from '../src/requester.js';

const quiet = { log() {}, warn() {}, error() {} };

test('the voice agent can ask the requester a question mid-call', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ answer: parsed.question.includes('8:30') ? 'Yes, 8:30 is fine.' : 'No.' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const yes = await askRequester({
    url: `http://127.0.0.1:${port}/ask`,
    question: 'Is 8:30 pm acceptable?',
    callId: 'call_1',
    logger: quiet,
  });
  server.close();
  assert.equal(yes.ok, true);
  assert.match(yes.answer, /8:30 is fine/);
});

test('with no endpoint the agent is told to check, not to invent', async () => {
  const result = await askRequester({ url: null, question: 'Is 8:30 ok?', callId: 'call_2', logger: quiet });
  assert.equal(result.ok, false);
  assert.match(result.reason, /No requester endpoint/);
});
