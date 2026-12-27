#!/usr/bin/env node
/**
 * Renders the two pages to static HTML for docs and screenshots. No server, no
 * Twilio account: it builds one finished call in memory and prints the pages.
 *
 *   node scripts/render-preview.mjs --out data/preview
 */
import fs from 'node:fs';
import path from 'node:path';

import { config, describeRuntime } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';
import { indexPage, resultPage } from '../src/views/pages.js';

const out = argValue('--out') ?? path.resolve('data/preview');
fs.mkdirSync(out, { recursive: true });

const quiet = { log() {}, warn() {}, error() {} };
const store = createStore({ dataDir: null });
const llm = createMockLLM();
const parsed = parseCallRequest({
  to: '+14155550123',
  objective: 'book_table',
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2026-01-02', time: '20:00', name: 'Zouhir' },
});
const job = store.create({ request: parsed.request, direction: 'outbound' });
store.update(job.id, { greeting: 'Hi, this is an AI assistant calling for Zouhir. I would like to book a table for two on Friday, January 2 at eight pm.' });

class QuietSink {
  send() {}
  sendDigits() {}
  end() {}
}

const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
const session = new CallSession({
  job: store.get(job.id),
  agent,
  llm,
  sink: new QuietSink(),
  config,
  store,
  onFinished: agent.onFinished,
  logger: quiet,
});
await session.start();
await session.onPrompt('Chez Amine, good evening.');
await session.onPrompt('Two at eight on Friday? Yes, that works. And the name?');
await session.onPrompt('Table for two, Friday eight pm, your reference is R four four seven one.');
await session.turnChain;

fs.writeFileSync(path.join(out, 'result.html'), resultPage({ job: store.get(job.id), runtime: describeRuntime() }));
fs.writeFileSync(
  path.join(out, 'index.html'),
  indexPage({ runtime: describeRuntime(), calls: store.list(10), baseUrl: config.publicBaseUrl }),
);
console.log(`wrote ${path.join(out, 'result.html')} and index.html`);

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? null : process.argv[index + 1];
}
