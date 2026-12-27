import { WebSocketServer } from 'ws';
import { isValidSignature } from '../signature.js';
import { TwilioSink } from './twilio-sink.js';
import { CallSession } from './session.js';
import { Recorder } from '../recording.js';
import { callFields } from '../log.js';

/**
 * WebSocket endpoint Conversation Relay connects to.
 *
 * Twilio signs the handshake with X-Twilio-Signature, so an unsigned or
 * mismatched connection is refused before any audio is exchanged.
 */
export function attachRelayServer(server, { config, store, createAgent, logger = console, liveSessions = null }) {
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
    let recorder = null;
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

      recorder?.frame('in', message);

      if (message.type === 'setup') {
        clearTimeout(setupTimer);
        // A reconnect after a dropped WebSocket: same call, same session, keep
        // the history instead of greeting the caller again.
        if (message.connectionType === 'reconnect' && sessions.has(message.callSid)) {
          const existing = sessions.get(message.callSid);
          existing.sink = sink;
          existing.record('system', `websocket reconnected (attempt ${message.reconnectAttempt ?? 1})`);
          logger.log(`[relay] reconnected call ${existing.id} on attempt ${message.reconnectAttempt ?? 1}`);
          sink.send({ type: 'text', token: 'Sorry, I lost you for a second. Where were we?', last: true, interruptible: true });
          return;
        }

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
        if (config.recordCalls) {
          recorder = new Recorder({ callId: job.id, request: job.request });
          agent.llm = recorder.wrapLLM(agent.llm);
          const send = sink.send.bind(sink);
          sink.send = (out) => {
            recorder.frame('out', out);
            return send(out);
          };
        }
        session = new CallSession({
          job: store.get(job.id),
          agent,
          llm: agent.llm,
          sink,
          config,
          store,
          onFinished: async (result, finishedJob) => {
            if (recorder) {
              try {
                const file = recorder.save(
                  config.recordingDir,
                  recorder.finish({ transcript: session.transcript, result, reason: finishedJob?.end_reason }),
                );
                logger.log(`[relay] recording saved: ${file}`);
              } catch (err) {
                logger.warn('[relay] could not save recording:', err.message);
              }
            }
            await agent.onFinished?.(result, finishedJob);
          },
          logger,
        });
        sessions.set(message.callSid, session);
        liveSessions?.set(job.id, session);
        await session.start();
        return;
      }

      if (!session) return;

      logger.relay?.(message.type, callFields({ callId: session.id, callSid: message.callSid, sessionId: message.sessionId }));

      switch (message.type) {
        case 'prompt': {
          // Turn detection sends start and interim transcripts with last=false,
          // then one end event. Only the end is a turn: acting on a partial one
          // makes the agent answer half a sentence.
          const state = message.turnState;
          if (state === 'start' || state === 'interim' || message.last === false) {
            session.onPartial?.(message.voicePrompt, state);
            return;
          }
          await session.onPrompt(message.voicePrompt, { lang: message.lang ?? null });
          break;
        }
        case 'interrupt':
          session.onInterrupt({ utteranceUntilInterrupt: message.utteranceUntilInterrupt });
          break;
        case 'dtmf':
          session.onDtmf(message.digit);
          break;
        case 'error':
          logger.relay?.('error', callFields({
            callId: session.id,
            callSid: message.callSid,
            sessionId: message.sessionId,
            code: message.code ?? null,
          }));
          session.onError(message.description ?? 'unknown relay error');
          break;
        case 'info':
          // configUpdated arrives when Conversation Relay switches TTS or STT
          // provider, which is how a failover becomes visible in the transcript.
          if (message.name === 'configUpdated') {
            logger.log(`[relay] provider config updated: ${JSON.stringify(message.value ?? {})}`);
            session.record('system', `provider config updated: ${JSON.stringify(message.value ?? {})}`);
          }
          break;
        default:
          break;
      }
    });

    ws.on('close', async () => {
      clearTimeout(setupTimer);
      if (session) {
        sessions.delete(session.job.twilio?.call_sid);
        liveSessions?.delete(session.id);
        await session.onTransportClosed('socket_closed');
      }
    });

    ws.on('error', (err) => logger.warn('[relay] socket error:', err.message));
  });

  return { wss, sessions };
}
