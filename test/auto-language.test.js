import test from 'node:test';
import assert from 'node:assert/strict';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';
import { codeForTag, AUTO_LANGUAGE } from '../src/languages.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = { ...baseConfig, callTimeoutSeconds: 30 };

class MemorySink {
  constructor() {
    this.messages = [];
    this.ended = null;
  }
  send(message) {
    this.messages.push(message);
  }
  sendDigits() {}
  end(handoff) {
    this.ended = handoff;
  }
  spoken() {
    return this.messages.filter((m) => m.type === 'text').map((m) => m.token).join('').trim();
  }
}

function buildJob(store, extra = {}) {
  const parsed = parseCallRequest({
    to: '+14155550123',
    objective: 'book_table',
    business: { name: 'Chez Amine' },
    details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
    ...extra,
  });
  assert.equal(parsed.ok, true);
  return store.create({ request: parsed.request, direction: 'outbound' });
}

test('"auto" is accepted, and a language tag maps to the voices we have', () => {
  assert.equal(parseCallRequest({ to: '+14155550123', objective: 'ask_question', details: { question: 'x' }, language: AUTO_LANGUAGE }).request.language, 'auto');
  assert.equal(parseCallRequest({ to: '+14155550123', objective: 'ask_question', details: { question: 'x' }, language: 'es' }).ok, false);
  assert.equal(codeForTag('fr-CA'), 'fr');
  assert.equal(codeForTag('ar-MA'), 'ar');
  assert.equal(codeForTag('en-GB'), 'en');
  assert.equal(codeForTag('de-DE'), null, 'no voice, no switch');
});

test('the session answers in the language it hears and switches the voice', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store, { language: 'auto' });
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  assert.equal(session.activeLanguage, null, 'nothing heard yet');

  await session.onPrompt('Chez Amine, bonsoir.', { lang: 'fr-FR' });
  await session.turnChain;
  assert.equal(session.activeLanguage, 'fr');
  assert.ok(sink.messages.some((m) => m.type === 'language' && m.ttsLanguage === 'fr-FR'));
  assert.ok(session.transcript.some((t) => t.role === 'system' && /answering in it/.test(t.text)));
  assert.ok(session.messages.some((m) => m.role === 'system' && /Answer in French/.test(m.content)));

  // The same language twice does not switch twice.
  const switches = sink.messages.filter((m) => m.type === 'language').length;
  await session.onPrompt('Deux personnes à huit heures.', { lang: 'fr-FR' });
  await session.turnChain;
  assert.equal(sink.messages.filter((m) => m.type === 'language').length, switches);

  // A tag we have no voice for changes nothing.
  await session.onPrompt('Dos personas.', { lang: 'es-ES' });
  await session.turnChain;
  assert.equal(session.activeLanguage, 'fr');

  await session.finish('test');
  const result = store.get(job.id).result;
  assert.equal(result.language, 'fr', 'the result is in the language the call was in');
});

test('a fixed-language call never switches', async () => {
  const store = createStore({ dataDir: null });
  const job = buildJob(store, { language: 'en' });
  const llm = createMockLLM();
  const sink = new MemorySink();
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const session = new CallSession({ job, agent, llm, sink, config, store, onFinished: agent.onFinished, logger: quiet });

  await session.start();
  await session.onPrompt('Chez Amine, bonsoir.', { lang: 'fr-FR' });
  await session.turnChain;
  assert.equal(session.activeLanguage, 'en');
  assert.equal(sink.messages.filter((m) => m.type === 'language').length, 0);
  await session.finish('test');
});

test('an auto call asks the recogniser for every language', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const appConfig = {
    ...baseConfig,
    dataDir: null,
    publicBaseUrl: 'http://localhost:9999',
    wsUrl: 'ws://localhost:9999/ws',
    apiKey: '',
    twilio: { ...baseConfig.twilio, accountSid: '', authToken: '', phoneNumber: '', configured: false, validateSignature: false },
  };
  const store = createStore({ dataDir: null });
  const { app, attach } = createApp({ config: appConfig, logger: quiet, llm: createMockLLM(), store });
  const server = http.createServer(app);
  attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const created = await fetch(`http://127.0.0.1:${port}/api/calls?dry_run=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: '+14155550123',
        objective: 'book_table',
        business: { name: 'Chez Amine' },
        details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
        language: 'auto',
      }),
    }).then((r) => r.json());
    const xml = await fetch(`http://127.0.0.1:${port}/voice/outbound?call_id=${created.call_id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CAtest&AnsweredBy=human',
    }).then((r) => r.text());
    assert.match(xml, /transcriptionLanguage="multi"/);
    assert.match(xml, /<Language code="fr-FR"/);
    assert.match(xml, /<Language code="ar-XA"/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
