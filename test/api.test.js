import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

import { createApp } from '../src/app.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createStore } from '../src/store.js';
import { config as baseConfig } from '../src/config.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = {
  ...baseConfig,
  dataDir: null,
  publicBaseUrl: 'http://localhost:9999',
  wsUrl: 'ws://localhost:9999/ws',
  apiKey: '',
  callTimeoutSeconds: 30,
  twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
};

async function boot() {
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, port, store, close: () => new Promise((resolve) => server.close(resolve)) };
}

const booking = {
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
};

function driveCall(port, callId, utterances) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue = [...utterances];
    let speaking = false;
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('relay drive timed out'));
    }, 8000);

    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          type: 'setup',
          sessionId: 'VXtest',
          callSid: 'CAtest',
          from: '+15550000000',
          to: '+15551111111',
          direction: 'outbound',
          customParameters: { call_id: callId },
        }),
      );
    });

    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== 'text' || !message.last || speaking) return;
      speaking = true;
      const next = queue.shift();
      if (next == null) return;
      setTimeout(() => {
        speaking = false;
        socket.send(JSON.stringify({ type: 'prompt', voicePrompt: next, last: true }));
      }, 20);
    });

    socket.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on('error', reject);
  });
}

test('the outbound webhook returns Conversation Relay TwiML for a known call', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /<ConversationRelay/);
    assert.match(xml, new RegExp(`call_id" value="${created.call_id}"`));
    assert.match(xml, /<Parameter name="mode" value="outbound"/);
  } finally {
    await ctx.close();
  }
});

test('an unknown call id gets a hangup, not a conversation', async () => {
  const ctx = await boot();
  try {
    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=call_missing`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    }).then((r) => r.text());
    assert.match(xml, /<Hangup/);
    assert.doesNotMatch(xml, /ConversationRelay/);
  } finally {
    await ctx.close();
  }
});

test('a bad request is rejected with a reason', async () => {
  const ctx = await boot();
  try {
    const res = await fetch(`http://127.0.0.1:${ctx.port}/api/calls`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, to: 'not-a-number' }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'invalid_request');
    assert.match(body.details.join(' '), /E\.164/);
  } finally {
    await ctx.close();
  }
});

test('without Twilio the API says so instead of pretending', async () => {
  const ctx = await boot();
  try {
    const res = await fetch(`http://127.0.0.1:${ctx.port}/api/calls`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.match(body.error, /Twilio is not configured/);
    assert.ok(body.hint);
  } finally {
    await ctx.close();
  }
});

test('a full relay conversation produces the structured result', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    }).then((r) => r.json());

    await driveCall(ctx.port, created.call_id, [
      'Chez Amine, good evening.',
      'Two at eight on Friday? Yes, that works. And the name?',
      'Table for two, Friday eight pm, your reference is R four four seven one.',
      "Yes, that's right.",
    ]);

    const { result, status } = await fetch(`http://127.0.0.1:${ctx.port}/api/calls/${created.call_id}`).then((r) => r.json());
    assert.equal(status, 'completed');
    assert.equal(result.outcome, 'confirmed');
    assert.equal(result.success, true);
    assert.equal(result.confirmation.time, '20:00');
    assert.equal(result.confirmation.reference, 'R 4 4 7 1');
    assert.ok(result.transcript.length >= 4);

    const ready = await fetch(`http://127.0.0.1:${ctx.port}/api/calls/${created.call_id}/result`);
    assert.equal(ready.status, 200);

    const page = await fetch(`http://127.0.0.1:${ctx.port}/r/${created.call_id}`).then((r) => r.text());
    assert.match(page, /success/);
    assert.match(page, /R 4 4 7 1/);
  } finally {
    await ctx.close();
  }
});

test('an Arabic call gets the Arabic voice and transcription language in TwiML', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, language: 'ar', details: { ...booking.details, name: 'زهير' } }),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /ttsLanguage="ar-XA"/);
    assert.match(xml, /transcriptionLanguage="ar-XA"/);
    assert.match(xml, /voice="ar-XA-Chirp3-HD-Aoede"/);
    assert.match(xml, /ttsProvider="Google"/);
    assert.match(xml, /زهير/);
  } finally {
    await ctx.close();
  }
});

test('a French call speaks French and keeps the Latin voice provider', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, language: 'fr' }),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /ttsLanguage="fr-FR"/);
    assert.match(xml, /Bonjour, je suis un assistant automatique/);
  } finally {
    await ctx.close();
  }
});

test('the TwiML carries the quality flags and the call hints', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /turnDetection="true"/);
    assert.match(xml, /ignoreBackchannel="true"/);
    assert.match(xml, /echoPromptFiltering="true"/);
    assert.match(xml, /includeInPrompt="turn-state"/);
    assert.match(xml, /hints="[^"]*Chez Amine/);
  } finally {
    await ctx.close();
  }
});

test('a suppressed number is refused before any dial', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/suppression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: booking.to, reason: 'asked not to be called' }),
    });
    assert.equal(created.status, 201);

    const res = await fetch(`http://127.0.0.1:${ctx.port}/api/calls`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'suppressed');
    assert.match(body.detail, /do-not-call/);

    const released = await fetch(`http://127.0.0.1:${ctx.port}/api/suppression/${encodeURIComponent(booking.to)}`, {
      method: 'DELETE',
    });
    assert.equal(released.status, 200);
  } finally {
    await ctx.close();
  }
});

test('the TwiML names a backup provider so a TTS failure does not end the call', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...booking, language: 'ar' }),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /<Failover>/);
    assert.match(xml, /code="ar-XA"[^>]*ttsProvider="Amazon"/);
    assert.match(xml, /events="config-updated"/);
  } finally {
    await ctx.close();
  }
});

test('every language is declared up front with its own voice', async () => {
  const ctx = await boot();
  try {
    const created = await fetch(`http://127.0.0.1:${ctx.port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(booking),
    }).then((r) => r.json());

    const xml = await fetch(`http://127.0.0.1:${ctx.port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());

    assert.match(xml, /<Language code="en-US"/);
    assert.match(xml, /<Language code="fr-FR"/);
    assert.match(xml, /<Language code="ar-XA"[^>]*voice="ar-XA-Chirp3-HD-Aoede"/);
  } finally {
    await ctx.close();
  }
});
