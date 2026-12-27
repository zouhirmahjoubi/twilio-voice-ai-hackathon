import crypto from 'node:crypto';

/**
 * Twilio signs requests with HMAC-SHA1 over the full URL plus every POST
 * parameter, sorted by name, concatenated as name+value with no separators.
 * Conversation Relay puts the same signature on the WebSocket handshake,
 * where there are no parameters, so the URL alone is signed.
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export function computeSignature(authToken, url, params = {}) {
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(payload, 'utf8')).digest('base64');
}

export function isValidSignature({ authToken, signature, url, params = {} }) {
  if (!authToken || !signature) return false;
  const expected = computeSignature(authToken, url, params);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
