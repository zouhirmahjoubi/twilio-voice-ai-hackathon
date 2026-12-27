import { outboundSystemPrompt, greetingFor } from './agents/prompts.js';
import { FINISH_CALL_TOOL } from './agents/tools.js';
import { toneProfile } from './tone.js';

/**
 * Intent in, a plan out.
 *
 * The caller sends an objective, its constraints and the things it must find
 * out. This turns that into the four things a call actually needs: what the
 * agent says first, the prompt it thinks with, when to stop, and the shape of
 * the result. All four come from one place, so they cannot drift apart.
 */
export function compilePlan({ request, today, language }) {
  const mustAsk = Array.isArray(request.must_ask) ? request.must_ask.filter(Boolean) : [];
  const stopCondition = describeStop(request, mustAsk);

  return {
    objective: request.objective,
    tone: toneProfile(request.tone).name,
    language: request.language,
    opening: greetingFor(request, request.language ?? 'en'),
    systemPrompt: outboundSystemPrompt({ request, today, language, mustAsk }),
    stopCondition,
    must_ask: mustAsk,
    extractionSchema: extractionSchema(),
  };
}

/** When the call is over, in one sentence an agent can act on. */
export function describeStop(request, mustAsk = []) {
  const extra = mustAsk.length ? `, and each of these is answered: ${mustAsk.join('; ')}` : '';
  // A recipe brings its own stop rule; the objective's default is the fallback.
  if (request?.stop_when) return `Stop when ${request.stop_when}${extra}.`;
  const base =
    request.objective === 'book_table'
      ? 'the booking is confirmed, or clearly refused, or the line reached voicemail or a wrong number'
      : 'the question is answered, or the person says they cannot answer it';
  return `Stop when ${base}${extra}.`;
}

/** The shape of the result, taken from the tool the model finishes with. */
export function extractionSchema() {
  const parameters = FINISH_CALL_TOOL.function.parameters;
  return {
    type: 'object',
    properties: Object.keys(parameters.properties),
    required: parameters.required ?? [],
  };
}
