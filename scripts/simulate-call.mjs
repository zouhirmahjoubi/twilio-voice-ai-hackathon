#!/usr/bin/env node
/**
 * Runs one outbound call with no phone line and no Twilio account: the outbound
 * agent talks to a model playing the restaurant. Same session code, same result
 * extraction, same structured output the API returns.
 *
 *   node scripts/simulate-call.mjs
 *   node scripts/simulate-call.mjs --scenario full
 *   node scripts/simulate-call.mjs --request my-request.json --out data/simulations
 *
 * Needs a model key unless LLM_PROVIDER=mock. Nothing here places a call.
 */
import fs from 'node:fs';
import path from 'node:path';

import { config } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createLLM } from '../src/llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { businessSimulatorPrompt } from '../src/agents/prompts.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';

const args = process.argv.slice(2);
const scenario = value('--scenario') ?? 'available';
const outDir = value('--out') ?? path.resolve('data/simulations');

const rawRequest = value('--request')
  ? JSON.parse(fs.readFileSync(value('--request'), 'utf8'))
  : {
      to: '+14155550123',
      objective: 'book_table',
      business: { name: 'Chez Amine' },
      details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
      constraints: { accept_alternative_time: true, latest_time: '21:00' },
    };

const parsed = parseCallRequest(rawRequest);
if (!parsed.ok) {
  console.error('Invalid request:', parsed.errors);
  process.exit(1);
}

const store = createStore({ dataDir: null });
const llm = createLLM(config.llm);
const job = store.create({ request: parsed.request, direction: 'outbound' });

const businessMessages = [
  { role: 'system', content: businessSimulatorPrompt({ businessName: parsed.request.business?.name ?? 'the restaurant', scenario }) },
];

class SimulatedLine {
  constructor() {
    this.pending = '';
    this.digits = [];
    this.ended = null;
    this.onAgentTurn = null;
  }
  send(message) {
    if (message.type === 'text') {
      this.pending += message.token ?? '';
      if (message.last) {
        const turn = this.pending.trim();
        this.pending = '';
        if (turn) queueMicrotask(() => this.onAgentTurn?.(turn));
      }
      return;
    }
    if (message.type === 'sendDigits') this.digits.push(message.digits);
  }
  sendDigits(digits) {
    this.digits.push(digits);
  }
  end(handoff) {
    this.ended = handoff;
  }
}

const line = new SimulatedLine();
const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: console });
const session = new CallSession({
  job,
  agent,
  llm,
  sink: line,
  config,
  store,
  onFinished: agent.onFinished,
  logger: console,
});

let turns = 0;
line.onAgentTurn = async (agentText) => {
  if (session.finished || turns >= 12) return;
  turns += 1;
  businessMessages.push({ role: 'user', content: agentText });
  const reply = await llm.complete({
    messages: businessMessages,
    temperature: 0.7,
    maxTokens: 120,
  });
  const text = (reply.text ?? '').trim();
  businessMessages.push({ role: 'assistant', content: text });
  if (!text || session.finished) return;
  console.log(`\n  restaurant: ${text}`);
  await session.onPrompt(text);
};

console.log(`Simulated call to ${parsed.request.business?.name ?? parsed.request.to} (scenario: ${scenario})`);
console.log(`Model: ${config.llm.provider}/${config.llm.model}\n`);
await session.start();

const deadline = Date.now() + 90_000;
while (!session.finished && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!session.finished) await session.finish('simulation_timeout');

const result = store.get(job.id).result;
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, `${job.id}.json`);
fs.writeFileSync(file, JSON.stringify(result, null, 2));

console.log('\n--- structured result ---');
console.log(JSON.stringify({ ...result, transcript: `${result.transcript.length} turns` }, null, 2));
console.log(`\nSaved to ${file}`);
process.exit(result.success ? 0 : 2);

function value(flag) {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
}
