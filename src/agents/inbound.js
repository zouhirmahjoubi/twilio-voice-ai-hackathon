import { inboundSystemPrompt } from './prompts.js';
import { languageProfile } from '../languages.js';
import { FINISH_CALL_TOOL, REQUEST_CALL_TOOL } from './tools.js';

/**
 * The demo line. A person dials the number and talks to the same service the
 * agents use, and can file a call request out loud.
 */
export function createInboundAgent({ job, llm, config, store, dialer, onFinished, logger = console }) {
  const today = new Date().toISOString().slice(0, 10);
  const language = languageProfile(job.request?.language);

  return {
    llm,
    onFinished,
    systemPrompt: inboundSystemPrompt({ today, canDialOut: config.allowInboundOutbound, language }),
    tools: [REQUEST_CALL_TOOL, FINISH_CALL_TOOL],
    greeting: 'Hi, you have reached the Call Relay demo line. Tell me a business to call and what you need, and I will bring back the answer.',

    async handleToolCall(name, args, { session }) {
      if (name === 'request_call') {
        const filed = await fileRequest({ args, config, store, dialer, logger, caller: job.twilio?.from });
        if (!filed.ok) {
          return { say: filed.reason };
        }
        if (filed.dialed) {
          return { say: `I have started the call. The result will appear on the results page under ${filed.job.id}.` };
        }
        return { say: `I have filed the request. It is queued as ${filed.job.id} and shows on the results page.` };
      }
      if (name === 'finish_call') return { finish: true };
      logger.warn(`[call ${job.id}] unknown tool: ${name}`);
      return {};
    },

    async finalize({ reason }) {
      return {
        outcome: reason === 'hangup' || reason === 'socket_closed' ? 'incomplete' : 'incomplete',
        summary: 'Inbound demo call. No structured outcome applies to this direction.',
        confidence: 1,
        extractionSource: 'inbound',
      };
    },
  };
}

async function fileRequest({ args, config, store, dialer, logger, caller }) {
  const { parseCallRequest } = await import('../result.js');
  const parsed = parseCallRequest({
    to: args.to,
    objective: 'book_table',
    business: { name: args.business_name },
    details: {
      party_size: Number(args.party_size),
      date: args.date,
      time: args.time,
      name: args.name,
      notes: caller ? `Requested by phone from ${caller}.` : null,
    },
  });
  if (!parsed.ok) {
    return { ok: false, reason: `I still need a valid phone number, party size, day, time and name. ${parsed.errors[0]}` };
  }

  const job = store.create({ request: parsed.request, direction: 'outbound', source: 'inbound_call' });
  if (!config.allowInboundOutbound || !dialer) return { ok: true, dialed: false, job };

  try {
    const call = await dialer.placeOutboundCall(job);
    store.update(job.id, { status: 'dialing', twilio: { call_sid: call.sid } });
    return { ok: true, dialed: true, job };
  } catch (err) {
    logger.error('[inbound] could not dial:', err.message);
    store.update(job.id, { status: 'failed', error: err.message });
    return { ok: true, dialed: false, job };
  }
}
