import { extractionPrompt, greetingFor } from './prompts.js';
import { compilePlan } from '../plan.js';
import { languageProfile } from '../languages.js';
import { FINISH_CALL_TOOL, PRESS_DIGITS_TOOL, ASK_REQUESTER_TOOL, STAY_SILENT_TOOL } from './tools.js';
import { askRequester } from '../requester.js';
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
  const language = languageProfile(request.language);
  const plan = compilePlan({ request, today, language });
  const greeting = plan.opening;

  return {
    llm,
    onFinished,
    systemPrompt: plan.systemPrompt,
    plan,
    // The requester tool only appears when there is somewhere to ask.
    tools: request.requester?.url
      ? [FINISH_CALL_TOOL, PRESS_DIGITS_TOOL, STAY_SILENT_TOOL, ASK_REQUESTER_TOOL]
      : [FINISH_CALL_TOOL, PRESS_DIGITS_TOOL, STAY_SILENT_TOOL],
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
      if (name === 'ask_requester') {
        const result = await askRequester({
          url: request.requester?.url,
          question: String(args.question ?? ''),
          callId: job.id,
          logger,
        });
        session.record('system', `asked the requester: ${args.question} -> ${result.answer ?? result.reason}`);
        return {
          say: result.ok
            ? `Let me confirm. ${result.answer}.`
            : 'Let me check that with the person I am calling for.',
        };
      }
      if (name === 'stay_silent') {
        return { silent: true };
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

      // Run this even when finish_call already gave us the outcome: it fills in
      // the plain-English summary and a confidence score.
      const extractionMessages = [
        { role: 'system', content: extractionPrompt({ request, transcript, language }) },
        { role: 'user', content: 'Return the JSON object for the call above.' },
      ];
      let extracted = null;
      for (const jsonMode of [true, false]) {
        try {
          const reply = await llm.complete({ messages: extractionMessages, jsonMode, temperature: 0, maxTokens: 600 });
          extracted = parseJsonLoose(reply.text);
          if (extracted) break;
          logger.warn(`[call ${job.id}] extraction returned no JSON (jsonMode=${jsonMode})`);
        } catch (err) {
          // Some providers reject structured output outright; try once without it.
          logger.warn(`[call ${job.id}] extraction failed (jsonMode=${jsonMode}): ${err.message}`);
        }
      }

      const merged = mergeExtraction(extracted ?? {}, pending ?? {}, request.details?.date ?? null);
      return { ...merged, extractionSource: pending ? 'tool_call_plus_extraction' : 'transcript_extraction' };
    },
  };
}

export function buildGreeting(request) {
  return greetingFor(request, languageProfile(request.language).code);
}

function isPastDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && String(value) < new Date().toISOString().slice(0, 10);
}

function mergeExtraction(extracted, pending, requestDate = null) {
  const confirmation = {
    reference: pick(pending.reference, extracted.confirmation?.reference),
    date: pick(pending.date, extracted.confirmation?.date),
    time: pick(pending.time, extracted.confirmation?.time),
    party_size: pick(pending.party_size, extracted.confirmation?.party_size),
    name: pick(pending.name, extracted.confirmation?.name),
    notes: pick(pending.notes, extracted.confirmation?.notes),
  };
  const outcome = pick(pending.outcome, extracted.outcome) ?? 'incomplete';

  // Models mis-hear years ("January two" becomes this January). A date in the
  // past is never the booking that was asked for, so fall back to the request.
  const requestedDate = requestDate;
  if (confirmation.date && isPastDate(confirmation.date)) {
    const fallback = extracted.confirmation?.date && !isPastDate(extracted.confirmation.date)
      ? extracted.confirmation.date
      : requestedDate;
    if (fallback) {
      confirmation.notes = [confirmation.notes, `Model heard ${confirmation.date}; using ${fallback}.`]
        .filter(Boolean)
        .join(' ');
      confirmation.date = fallback;
    }
  }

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

  // Two independent reads of the same call (the tool call during the call, the
  // extraction after it) disagreeing is a signal worth returning, not averaging.
  const contradictions = [];
  for (const field of ['reference', 'date', 'time', 'party_size', 'name']) {
    const fromTool = pending?.[field];
    const fromExtraction = extracted.confirmation?.[field];
    if (fromTool != null && fromExtraction != null && String(fromTool) !== String(fromExtraction)) {
      contradictions.push({ field, values: [String(fromTool), String(fromExtraction)], source: ['tool_call', 'extraction'] });
    }
  }

  return {
    outcome: finalOutcome,
    contradictions,
    confirmation,
    alternatives: Array.isArray(pending.alternatives) && pending.alternatives.length
      ? pending.alternatives
      : Array.isArray(extracted.alternatives)
        ? extracted.alternatives
        : [],
    // The approval gate is the caller's own decision to make: it survives the
    // extraction pass untouched.
    approval_required: pending.approval_required ?? extracted.approval_required ?? null,
    retry: extracted.retry ?? pending.retry ?? null,
    summary: pick(extracted.summary, null),
    confidence: typeof extracted.confidence === 'number' ? extracted.confidence : null,
    notes,
  };
}

function pick(primary, fallback) {
  if (primary != null && primary !== '') return primary;
  return fallback ?? null;
}
