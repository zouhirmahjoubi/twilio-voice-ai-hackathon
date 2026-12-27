/**
 * Conversation Relay error codes, turned into decisions.
 * https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
 */
const TABLE = {
  64101: { decision: 'do_not_retry', why: 'Invalid TwiML configuration. Retrying sends the same bad config.' },
  64102: { decision: 'retry_with_backoff', why: 'Twilio could not reach the WebSocket. Usually a URL or tunnel problem.' },
  64103: { decision: 'retry_now', why: 'Twilio internal error. A fresh call is worth one try.' },
  64104: { decision: 'do_not_retry', why: 'The call hit the maximum duration.' },
  64105: { decision: 'retry_now', why: 'The WebSocket ended unexpectedly. Reconnect or redial once.' },
  64106: { decision: 'do_not_retry', why: 'A language or voice combination is not supported by the provider.' },
  64107: { decision: 'fix_and_retry', why: 'A message we sent was rejected. Fix the payload before retrying.' },
  64108: { decision: 'retry_now', why: 'No audio arrived. Usually a network problem on the call leg.' },
  64109: { decision: 'queue', why: 'Concurrency limit reached. Wait for a slot instead of redialling.' },
  64110: { decision: 'do_not_retry', why: 'The account has not accepted the AI/ML addendum, so Conversation Relay is off.' },
  64111: { decision: 'retry_now', why: 'The text-to-speech provider returned an error.' },
  64112: { decision: 'retry_now', why: 'The text-to-speech provider failed to convert text.' },
  64114: { decision: 'retry_with_backoff', why: 'The speech-to-text provider connection failed.' },
};

export function decisionForError(description = '') {
  const match = String(description).match(/code:\s*(\d{5})/);
  const code = match ? Number(match[1]) : null;
  const row = code ? TABLE[code] : null;
  return {
    code,
    decision: row?.decision ?? 'unknown',
    why: row?.why ?? 'Not a documented Conversation Relay code; read the message before deciding.',
  };
}
