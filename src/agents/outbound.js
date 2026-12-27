import { outboundSystemPrompt, extractionPrompt, spokenDate, spokenTime, spokenNumber } from './prompts.js';
import { FINISH_CALL_TOOL, PRESS_DIGITS_TOOL } from './tools.js';
import { parseJsonLoose } from '../result.js';

/**
 * The agent that phones a business on someone's behalf.
 *
 * Two ways to get the structured result: the model calls finish_call during the
 * call, or, if the call ends without that, a second pass reads the transcript
 * and extracts it. finish_call wins where the two disagree, because it was
 * written while the person was still on the line.
 */
export function createOutboundAgent({ job, llm, config, onFinished, logger = console }) {
  const request = job.request;
  const today = new Date().toISOString().slice(0, 10);
  const greeting = buildGreeting(request);

  return {
    llm,
    onFinished,
    systemPrompt: outboundSystemPrompt({ request, today }),
    tools: [FINISH_CALL_TOOL, PRESS_DIGITS_TOOL],
    greeting,

    async handleToolCall(name, args, { session }) {
      if (name === 'press_digits') {
        const digits = String(args.digits ?? '').replace(/[^0-9w#*]/gi, '');
        if (digits) {
          session.sink.sendDigits(digits);
          session.record('system', `pressed ${digits}`, { dtmf: true });
        }
        return {};
      }
      if (name === 'finish_call') {
        return { finish: true };
      }
      logger.warn(`[call ${job.id}] unknown tool: ${name}`);
      return {};
    },

    async finalize({ transcript, reason, pending }) {
      const personTurns = transcript.filter((entry) => entry.role === 'person' && !entry.dtmf);
      if (personTurns.length === 0) {
        const outcome = reason === 'socket_closed' ? 'no_answer' : 'no_answer';
        return {
          ...(pending ?? {}),
          outcome: pending?.outcome ?? outcome,
          summary: 'Nobody spoke on the call.',
          confidence: 0.6,
          extractionSource: pending ? 'tool_call' : 'no_speech',
        };
      }

      let extracted = null;
      try {
        // Run this even when finish_call already gave us the outcome: it fills
        // in the plain-English summary and a confidence score.
        const reply = await llm.complete({
          messages: [{ role: 'system', content: extractionPrompt({ request, transcript }) }],
          jsonMode: true,
          temperature: 0,
          maxTokens: 500,
        });
        extracted = parseJsonLoose(reply.text);
      } catch (err) {
        logger.error(`[call ${job.id}] extraction call failed:`, err.message);
      }

      const merged = mergeExtraction(extracted ?? {}, pending ?? {});
      return { ...merged, extractionSource: pending ? 'tool_call_plus_extraction' : 'transcript_extraction' };
    },
  };
}

export function buildGreeting(request) {
  const { details } = request;
  if (request.objective === 'book_table') {
    return `Hi, this is an AI assistant calling for ${details.name}. I would like to book a table for ${spokenNumber(details.party_size)} on ${spokenDate(details.date)} at ${spokenTime(details.time)}.`;
  }
  return `Hi, this is an AI assistant calling with a quick question about ${request.business?.name ?? 'your business'}.`;
}

function mergeExtraction(extracted, pending) {
  const confirmation = {
    reference: pick(pending.reference, extracted.confirmation?.reference),
    date: pick(pending.date, extracted.confirmation?.date),
    time: pick(pending.time, extracted.confirmation?.time),
    party_size: pick(pending.party_size, extracted.confirmation?.party_size),
    name: pick(pending.name, extracted.confirmation?.name),
    notes: pick(pending.notes, extracted.confirmation?.notes),
  };
  const outcome = pick(pending.outcome, extracted.outcome) ?? 'incomplete';

  // A "confirmed" booking with no time and no reference is a hallucination far
  // more often than a real booking. Downgrade it and say so.
  let finalOutcome = outcome;
  let notes = confirmation.notes;
  if (finalOutcome === 'confirmed' && !confirmation.time && !confirmation.reference) {
    finalOutcome = 'incomplete';
    notes = [notes, 'Marked incomplete: the call never produced a confirmed time or reference.']
      .filter(Boolean)
      .join(' ');
  }

  return {
    outcome: finalOutcome,
    confirmation,
    alternatives: Array.isArray(pending.alternatives) && pending.alternatives.length
      ? pending.alternatives
      : Array.isArray(extracted.alternatives)
        ? extracted.alternatives
        : [],
    summary: pick(extracted.summary, null),
    confidence: typeof extracted.confidence === 'number' ? extracted.confidence : null,
    notes,
  };
}

function pick(primary, fallback) {
  if (primary != null && primary !== '') return primary;
  return fallback ?? null;
}
