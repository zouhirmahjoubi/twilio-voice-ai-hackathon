/**
 * Ask the requesting agent a question during the call.
 *
 * The classic voice-booking failure is the agent agreeing to a slot the person
 * it works for cannot make. If the request carries a `requester.url`, the voice
 * agent can ask, mid-call, and get an answer before it agrees to anything.
 */
export async function askRequester({ url, question, callId, timeoutMs = 5000, fetchImpl = fetch, logger = console }) {
  if (!url) return { ok: false, answer: null, reason: 'No requester endpoint was configured for this call.' };
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ call_id: callId, question }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, answer: null, reason: `The requester endpoint answered ${res.status}.` };
    const data = await res.json().catch(() => ({}));
    const answer = data.answer ?? data.response ?? data.text ?? null;
    return answer
      ? { ok: true, answer: String(answer), reason: null }
      : { ok: false, answer: null, reason: 'The requester endpoint returned no answer.' };
  } catch (err) {
    logger.warn(`[requester] ${callId}: ${err.message}`);
    return { ok: false, answer: null, reason: `Could not reach the requester: ${err.message}` };
  }
}
