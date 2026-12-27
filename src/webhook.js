import crypto from 'node:crypto';

/**
 * Completion webhooks, signed and retried.
 *
 * An agent should not have to poll. It gives a URL, and gets one POST when the
 * call ends: `call.completed` or `call.failed`, with the result attached and an
 * HMAC over the exact body so it can trust that the call really finished.
 */
export function signPayload(secret, body) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

export function eventNameFor(result) {
  return result?.success ? 'call.completed' : 'call.failed';
}

/**
 * Deliver one event. Retries a few times on network errors and 5xx; a 4xx means
 * the receiver is not going to take it, so it stops.
 */
export async function deliverCallback({ url, secret, result, jobId, attempts = 3, logger = console, fetchImpl = fetch }) {
  const payload = {
    event: eventNameFor(result),
    call_id: jobId,
    occurred_at: new Date().toISOString(),
    result,
  };
  const body = JSON.stringify(payload);
  const headers = {
    'content-type': 'application/json',
    'x-callrelay-event': payload.event,
  };
  if (secret) headers['x-callrelay-signature'] = signPayload(secret, body);

  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetchImpl(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
      if (res.ok) return { delivered: true, attempts: attempt, status: res.status };
      lastError = `HTTP ${res.status}`;
      if (res.status >= 400 && res.status < 500) return { delivered: false, attempts: attempt, error: lastError };
    } catch (err) {
      lastError = err.message;
    }
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }
  logger.warn(`[webhook] ${payload.event} for ${jobId} not delivered after ${attempts} attempts: ${lastError}`);
  return { delivered: false, attempts, error: lastError };
}
