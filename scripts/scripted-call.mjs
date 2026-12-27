#!/usr/bin/env node
/**
 * One whole call against a scripted restaurant: no phone, no model, no spend.
 *
 *   npm run scripted-call
 *   npm run scripted-call -- --scenario full
 *   npm run scripted-call -- --scenario angry --language ar
 *
 * The counterparty has rules (hours, availability, refusals), so the flow can be
 * rehearsed as many times as you like. With LLM_PROVIDER=mock the agent is
 * scripted too, which makes the whole run deterministic.
 */
import { config } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createLLM } from '../src/llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { createCounterparty, COUNTERPARTY_SCENARIOS } from '../src/counterparty.js';
import { CallSession } from '../src/relay/session.js';
import { parseCallRequest } from '../src/result.js';

const args = process.argv.slice(2);
const value = (flag) => {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
};

const scenario = value('--scenario') ?? 'receptionist';
if (!COUNTERPARTY_SCENARIOS.includes(scenario)) {
  console.error(`Unknown scenario "${scenario}". Try: ${COUNTERPARTY_SCENARIOS.join(', ')}`);
  process.exit(2);
}
const language = value('--language') ?? 'en';

const parsed = parseCallRequest({
  to: '+14155550123',
  objective: 'book_table',
  language,
  business: { name: 'Chez Amine' },
  details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
  constraints: { accept_alternative_time: true },
});
if (!parsed.ok) {
  console.error(parsed.errors);
  process.exit(2);
}

const store = createStore({ dataDir: null });
const llm = createLLM(config.llm);
const job = store.create({ request: parsed.request, direction: 'outbound' });
const counterparty = createCounterparty({ scenario });

const sink = {
  pending: '',
  onTurn: null,
  send(message) {
    if (message.type === 'text') {
      this.pending += message.token ?? '';
      if (message.last) {
        const turn = this.pending.trim();
        this.pending = '';
        if (turn) queueMicrotask(() => this.onTurn?.(turn));
      }
    }
  },
  sendDigits(digits) {
    console.log(`  [agent pressed ${digits}]`);
  },
  end() {},
  close() {},
};

const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: console });
const session = new CallSession({ job, agent, llm, sink, config, store, logger: console, onFinished: agent.onFinished });

let turns = 0;
sink.onTurn = async (agentTurn) => {
  if (session.finished || turns >= 8) return;
  turns += 1;
  const reply = counterparty.respond(agentTurn);
  if (!reply.text) return;
  console.log(`\n  ${scenario}: ${reply.text}`);
  await session.onPrompt(reply.text);
};

console.log(`Scripted call: ${scenario}, ${language}, model ${config.llm.provider}/${config.llm.model}`);
console.log(`  restaurant: ${counterparty.greeting}`);
await session.onPrompt(counterparty.greeting);

const deadline = Date.now() + 30000;
while (!session.finished && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 20));
}
if (!session.finished) await session.finish('scripted_timeout');

const result = store.get(job.id).result;
console.log('\n--- result ---');
console.log(
  JSON.stringify(
    {
      outcome: result.outcome,
      success: result.success,
      reference: result.confirmation.reference,
      date: result.confirmation.date,
      time: result.confirmation.time,
      name: result.confirmation.name,
      summary: result.summary,
      contract: result.contract,
    },
    null,
    2,
  ),
);
process.exit(result.success ? 0 : 2);
