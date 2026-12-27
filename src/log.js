/**
 * One JSON line per event, keyed by the ids Twilio gives us.
 *
 * Debugging a phone call without a timeline is guesswork: the interesting
 * failure is usually "the person said something and nothing happened", and the
 * only way to see it is a line per event with the call id, the session id and,
 * when there is one, the Conversation Relay error code.
 *
 * LOG_FORMAT=json turns it on. The default stays human-readable, because most
 * of the time a person is reading the terminal.
 */

const LEVELS = ['debug', 'log', 'warn', 'error'];

export function createLogger({ json = false, sink = console } = {}) {
  const emit = (level, message, fields = {}) => {
    if (!json) {
      const tail = Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
      sink[level === 'debug' ? 'log' : level](`${message}${tail}`);
      return;
    }
    const line = {
      ts: new Date().toISOString(),
      level,
      msg: String(message),
      ...fields,
    };
    sink[level === 'debug' ? 'log' : level](JSON.stringify(line));
  };

  const logger = {
    debug: (msg, fields) => emit('debug', msg, fields),
    log: (msg, fields) => emit('log', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    /** A relay event, with the ids that make it findable later. */
    relay: (event, fields = {}) => emit('log', `relay:${event}`, { event, ...fields }),
  };
  return logger;
}

/** The ids that identify one call across every log line. */
export function callFields({ callId = null, callSid = null, sessionId = null, code = null } = {}) {
  const fields = {};
  if (callId) fields.call_id = callId;
  if (callSid) fields.call_sid = callSid;
  if (sessionId) fields.session_id = sessionId;
  if (code != null) fields.code = code;
  return fields;
}

export { LEVELS };
