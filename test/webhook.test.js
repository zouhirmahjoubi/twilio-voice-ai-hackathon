import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

import { deliverCallback, eventNameFor, signPayload } from '../src/webhook.js';

const quiet = { log() {}, warn() {}, error() {} };

test('a signature is an HMAC over the exact body', () => {
  const secret = 'shhh';
  const body = '{"a":1}';
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  assert.equal(signPayload(secret, body), expected);
});

test('the event name says whether the call worked', () => {
  assert.equal(eventNameFor({ success: true }), 'call.completed');
  assert.equal(eventNameFor({ success: false }), 'call.failed');
});

test('a webhook arrives signed, and a 500 is retried', async () => {
  let received = 0;
  let lastHeaders = null;
  let lastBody = null;
  const server = http.createServer((req, res) => {
    received += 1;
    lastHeaders = req.headers;
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      lastBody = body;
      res.statusCode = received === 1 ? 500 : 200;
      res.end('ok');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const delivery = await deliverCallback({
    url: `http://127.0.0.1:${port}/hook`,
    secret: 'shhh',
    result: { success: true, outcome: 'confirmed' },
    jobId: 'call_test',
    logger: quiet,
  });
  server.close();

  assert.equal(delivery.delivered, true);
  assert.equal(delivery.attempts, 2);
  assert.equal(lastHeaders['x-callrelay-event'], 'call.completed');
  assert.equal(lastHeaders['x-callrelay-signature'], signPayload('shhh', lastBody));
  assert.equal(JSON.parse(lastBody).call_id, 'call_test');
});

test('a 4xx is not retried', async () => {
  const server = http.createServer((req, res) => {
    res.statusCode = 404;
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const delivery = await deliverCallback({
    url: `http://127.0.0.1:${port}/hook`,
    secret: null,
    result: { success: false },
    jobId: 'call_x',
    logger: quiet,
  });
  server.close();
  assert.equal(delivery.delivered, false);
  assert.equal(delivery.attempts, 1);
});
