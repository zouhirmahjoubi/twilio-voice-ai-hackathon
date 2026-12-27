import { WebSocketServer } from 'ws';
import { isValidSignature } from '../signature.js';
import { TwilioSink } from './twilio-sink.js';
import { CallSession } from './session.js';

/**
 * WebSocket endpoint Conversation Relay connects to.
 *
 * Twilio signs the handshake with X-Twilio-Signature, so an unsigned or
 * mismatched connection is refused before any audio is exchanged.
 */
export function attachRelayServer(server, { config, store, createAgent, logger = console }) {
  const wss = new WebSocketServer({ noServer: true });
  const sessions = new Map();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, config.publicBaseUrl);
    // Other upgrade paths belong to other handlers (the browser simulator).
    if (url.pathname !== '/ws') return;
    if (config.twilio.configured && config.twilio.validateSignature) {
      const signature = req.headers['x-twilio-signature'];
      const absolute = `${config.wsUrl}`;
      if (!isValidSignature({ authToken: config.twilio.authToken, signature, url: absolute })) {
        logger.warn('[relay] rejected WebSocket handshake: bad X-Twilio-Signature');
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    const sink = new TwilioSink(ws, { logger });
    let session = null;
    let setupTimer = setTimeout(() => {
      logger.warn('[relay] no setup message within 15s; closing');
      ws.close(1008, 'no setup');
    }, 15000);
    setupTimer.unref?.();

    ws.on('message', async (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (message.type === 'setup') {
        clearTimeout(setupTimer);
        const callId = message.customParameters?.call_id;
        const job = callId ? store.get(callId) : null;
        if (!job) {
          logger.warn(`[relay] setup for unknown call_id ${callId ?? '(none)'}`);
          sink.send({ type: 'text', token: 'Sorry, this call is not attached to a request. Goodbye.', last: true });
          sink.end({ reason: 'unknown_call' });
          return;
        }
        store.update(job.id, {
          status: 'in_progress',
          twilio: {
            call_sid: message.callSid,
            session_id: message.sessionId,
            from: message.from,
            to: message.to,
            direction: message.direction,
            answered_by: job.twilio?.answered_by ?? null,
          },
        });
        const agent = await createAgent(job);
        session = new CallSession({
          job: store.get(job.id),
          agent,
          llm: agent.llm,
          sink,
          config,
          store,
          onFinished: agent.onFinished,
          logger,
        });
        sessions.set(message.callSid, session);
        await session.start();
        return;
      }

      if (!session) return;

      switch (message.type) {
        case 'prompt':
          if (message.last === false) return; // interim transcript; wait for the end of the turn
          await session.onPrompt(message.voicePrompt);
          break;
        case 'interrupt':
          session.onInterrupt({ utteranceUntilInterrupt: message.utteranceUntilInterrupt });
          break;
        case 'dtmf':
          session.onDtmf(message.digit);
          break;
        case 'error':
          session.onError(message.description ?? 'unknown relay error');
          break;
        default:
          break;
      }
    });

    ws.on('close', async () => {
      clearTimeout(setupTimer);
      if (session) {
        sessions.delete(session.job.twilio?.call_sid);
        await session.onTransportClosed('socket_closed');
      }
    });

    ws.on('error', (err) => logger.warn('[relay] socket error:', err.message));
  });

  return { wss, sessions };
}
