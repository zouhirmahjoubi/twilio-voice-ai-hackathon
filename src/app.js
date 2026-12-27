import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { config as defaultConfig, describeRuntime } from './config.js';
import { createStore } from './store.js';
import { createLLM } from './llm.js';
import { createDialer } from './dialer.js';
import { conversationRelayTwiml, hangupTwiml } from './twiml.js';
import { attachRelayServer } from './relay/attach.js';
import { Recorder } from './recording.js';
import { deliverCallback } from './webhook.js';
import { checkCallWindow } from './hours.js';
import { createSuppressionList } from './suppression.js';
import { createCallQueue } from './queue.js';
import { createOutboundAgent, buildGreeting } from './agents/outbound.js';
import { createInboundAgent } from './agents/inbound.js';
import { inboundGreeting } from './agents/prompts.js';
import { languageProfile, LANGUAGES } from './languages.js';
import { parseCallRequest, normalizeResult } from './result.js';
import { indexPage, resultPage, notFoundPage, livePage, liveIndexPage } from './views/pages.js';

/**
 * Everything the server does, built from injectable parts so tests can run it
 * with a scripted model and no Twilio account.
 */
export function createApp({ config = defaultConfig, logger = console, llm: providedLLM, store: providedStore } = {}) {
  const store = providedStore ?? createStore({ dataDir: config.dataDir });
  const llm = providedLLM ?? createLLM(config.llm);
  const dialer = createDialer({ config, logger });
  const suppression = createSuppressionList({ dataDir: config.dataDir });
  const callQueue = createCallQueue({ maxConcurrent: config.maxConcurrentCalls, logger });
  const queueWaiting = [];

  /** Start the next queued call, if there is room and one is waiting. */
  async function drainQueue() {
    while (queueWaiting.length > 0) {
      const id = queueWaiting[0];
      const job = store.get(id);
      if (!job) {
        queueWaiting.shift();
        continue;
      }
      if (!callQueue.reserve(id)) return;
      queueWaiting.shift();
      try {
        const call = await dialer.placeOutboundCall(job);
        store.update(id, { status: 'dialing', twilio: { call_sid: call.sid } });
      } catch (err) {
        callQueue.release(id);
        logger.error(`[queue] could not place call ${id}: ${err.message}`);
        store.update(id, { status: 'failed', error: err.message });
        notifyFinished(id);
      }
    }
  }
  const runtime = describeRuntime();

  // ---- finished-call fan-out: long polls and callbacks ----
  const waiters = new Map();

  function waitForResult(id, timeoutMs) {
    const existing = store.get(id);
    if (existing?.result) return Promise.resolve(existing);
    return new Promise((resolve) => {
      const set = waiters.get(id) ?? new Set();
      const entry = {};
      const done = () => {
        clearTimeout(timer);
        set.delete(entry);
        if (set.size === 0) waiters.delete(id);
        resolve(store.get(id));
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref?.();
      entry.resolve = done;
      set.add(entry);
      waiters.set(id, set);
    });
  }

  function notifyFinished(id) {
    for (const waiter of [...(waiters.get(id) ?? [])]) waiter.resolve();
  }

  async function onFinished(result, job) {
    callQueue.release(job.id);
    drainQueue().catch((err) => logger.error('[queue] drain failed:', err.message));
    notifyFinished(job.id);
    const callbackUrl = job.request?.callback_url;
    if (!callbackUrl) return;
    const delivery = await deliverCallback({
      url: callbackUrl,
      secret: job.request?.callback_secret ?? config.callbackSecret ?? null,
      result,
      jobId: job.id,
      logger,
    });
    store.update(job.id, { callback: delivery });
  }

  async function createAgent(job) {
    if (job.direction === 'inbound') {
      return createInboundAgent({ job, llm, config, store, dialer, onFinished, logger });
    }
    return createOutboundAgent({ job, llm, config, onFinished, logger });
  }

  /** TwiML voice settings for the language the call is being conducted in. */
  function voiceFor(language) {
    return {
      ttsProvider: language.ttsProvider,
      voice: language.voice,
      transcriptionProvider: language.transcriptionProvider,
      speechModel: language.speechModel,
      ttsLanguage: language.bcp47,
      transcriptionLanguage: language.bcp47,
      failover: language.failover ? { code: language.bcp47, ...language.failover } : null,
    };
  }

  /**
   * Declare every language up front, each with its own voice, so a mid-call
   * switch does not silently swap to a different-sounding voice.
   */
  function declaredLanguages() {
    return Object.values(LANGUAGES).map((language) => ({
      code: language.bcp47,
      ttsProvider: language.ttsProvider,
      voice: language.voice,
      transcriptionProvider: language.transcriptionProvider,
    }));
  }

  /** Words the speech recogniser is likely to meet on this particular call. */
  function hintsFor(request) {
    const words = new Set(['reservation', 'booking', 'table']);
    if (request?.business?.name) words.add(request.business.name);
    if (request?.details?.name) words.add(request.details.name);
    return [...words].filter(Boolean).join(',');
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json({ limit: '256kb' }));
  app.use((req, _res, next) => {
    logger.log(`${req.method} ${req.path}`);
    next();
  });

  function requireApiKey(req, res, next) {
    if (!config.apiKey) return next();
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : req.get('x-api-key');
    if (token === config.apiKey) return next();
    return res.status(401).json({ error: 'unauthorized', detail: 'Send Authorization: Bearer <API_KEY>.' });
  }

  // ---- voice webhooks ----

  /** A person dialled the demo line. */
  app.post('/voice/inbound', (req, res) => {
    const from = req.body.From ?? null;
    const to = req.body.To ?? null;
    // A person dialling the demo line speaks whatever the line is set to.
    const language = languageProfile(config.defaultLanguage);
    const greeting = inboundGreeting(language.code);

    const job = store.create({
      direction: 'inbound',
      request: { objective: 'inbound_demo', to, language: language.code },
      greeting,
    });
    store.update(job.id, { twilio: { call_sid: req.body.CallSid ?? null, from, to } });

    res.type('text/xml').send(
      conversationRelayTwiml({
        wsUrl: config.wsUrl,
        greeting,
        actionUrl: `${config.publicBaseUrl}/voice/relay-action?call_id=${encodeURIComponent(job.id)}`,
        customParameters: { call_id: job.id, mode: 'inbound' },
        voice: voiceFor(language),
        languages: declaredLanguages(),
      }),
    );
  });

  /** Twilio fetched the outbound leg's TwiML: the business has answered. */
  app.post('/voice/outbound', (req, res) => {
    const callId = String(req.query.call_id ?? req.body.call_id ?? '');
    const job = store.get(callId);
    if (!job) {
      logger.warn(`[voice/outbound] unknown call_id ${callId}`);
      res.type('text/xml').send(hangupTwiml('Sorry, this call is not attached to a request. Goodbye.'));
      return;
    }

    const answeredBy = String(req.body.AnsweredBy ?? 'unknown');
    const machine = answeredBy.startsWith('machine') || answeredBy === 'fax';

    store.update(job.id, {
      status: machine ? 'voicemail' : 'in_progress',
      twilio: {
        ...(job.twilio ?? {}),
        call_sid: req.body.CallSid ?? job.twilio?.call_sid ?? null,
        answered_by: answeredBy,
      },
    });

    if (machine) {
      // Do not hold a conversation with a voicemail greeting. Report it instead.
      const result = normalizeResult(
        {
          outcome: 'voicemail',
          summary: 'The number answered with a machine, so no conversation was attempted.',
          confidence: 1,
        },
        {
          callId: job.id,
          status: 'voicemail',
          objective: job.request?.objective ?? null,
          transcript: [],
          startedAt: job.created_at,
          endedAt: new Date().toISOString(),
          seconds: 0,
          direction: 'outbound',
          twilio: store.get(job.id)?.twilio,
          extractionSource: 'answering_machine_detection',
        },
      );
      store.update(job.id, { result });
      notifyFinished(job.id);
      res.type('text/xml').send(hangupTwiml('Reached voicemail. I will try again later. Goodbye.'));
      return;
    }

    const language = languageProfile(job.request?.language);
    const greeting = buildGreeting(job.request);
    store.update(job.id, { greeting });
    res.type('text/xml').send(
      conversationRelayTwiml({
        wsUrl: config.wsUrl,
        greeting,
        actionUrl: `${config.publicBaseUrl}/voice/relay-action?call_id=${encodeURIComponent(job.id)}`,
        customParameters: { call_id: job.id, mode: 'outbound' },
        hints: hintsFor(job.request),
        voice: voiceFor(language),
        languages: declaredLanguages(),
      }),
    );
  });

  /** The <Connect> verb ended: Conversation Relay is done with this call. */
  app.post('/voice/relay-action', (req, res) => {
    const callId = String(req.query.call_id ?? req.body.call_id ?? '');
    const job = store.get(callId);
    let handoff = null;
    try {
      handoff = req.body.handoffData ? JSON.parse(req.body.handoffData) : null;
    } catch {
      handoff = { raw: String(req.body.handoffData ?? '') };
    }
    if (job) {
      store.update(job.id, {
        relay_action: { handoff, at: new Date().toISOString(), call_status: req.body.CallStatus ?? null },
      });
    }
    res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  /** Twilio call lifecycle. Catches no-answer, busy and failed before any speech. */
  app.post('/voice/status', (req, res) => {
    const callId = String(req.query.call_id ?? '');
    const job = store.get(callId);
    if (!job) return res.status(204).end();

    const callStatus = String(req.body.CallStatus ?? '');
    store.update(job.id, {
      twilio: {
        ...(job.twilio ?? {}),
        call_sid: req.body.CallSid ?? job.twilio?.call_sid ?? null,
        call_status: callStatus,
        answered_by: req.body.AnsweredBy ?? job.twilio?.answered_by ?? null,
        duration: req.body.CallDuration ?? job.twilio?.duration ?? null,
      },
    });

    const terminal = ['no-answer', 'busy', 'failed', 'canceled'].includes(callStatus);
    if (terminal && !job.result) {
      const outcome = callStatus === 'busy' || callStatus === 'no-answer' ? 'no_answer' : 'failed';
      const summary =
        callStatus === 'busy'
          ? 'The line was busy.'
          : callStatus === 'no-answer'
            ? 'Nobody answered.'
            : `The call ended before it connected (${callStatus}).`;
      const result = normalizeResult(
        { outcome, summary, confidence: 1 },
        {
          callId: job.id,
          status: outcome === 'no_answer' ? 'no_answer' : 'failed',
          objective: job.request?.objective ?? null,
          transcript: job.transcript ?? [],
          startedAt: job.created_at,
          endedAt: new Date().toISOString(),
          seconds: Number(req.body.CallDuration ?? 0),
          direction: job.direction,
          twilio: store.get(job.id)?.twilio,
          extractionSource: 'call_status',
        },
      );
      store.update(job.id, { result });
      notifyFinished(job.id);
    }

    res.status(204).end();
  });

  // ---- agent-facing API ----

  app.post('/api/calls', requireApiKey, async (req, res) => {
    const parsed = parseCallRequest(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: 'invalid_request', details: parsed.errors });
    }

    const suppressed = suppression.has(parsed.request.to);
    if (suppressed && req.body.force !== true) {
      return res.status(403).json({
        error: 'suppressed',
        detail: `This number is on the do-not-call list (${suppressed.reason}, added ${suppressed.added_at}).`,
      });
    }

    const timeZone = parsed.request.business?.timezone ?? config.defaultCallTimezone;
    if (timeZone) {
      const window = checkCallWindow({
        timeZone,
        earliest: config.callWindowStart,
        latest: config.callWindowEnd,
      });
      if (!window.allowed && req.body.force !== true) {
        return res.status(409).json({
          error: 'outside_calling_hours',
          detail: window.reason,
          next_opening: window.next_opening,
          local_time: window.local,
        });
      }
    }

    const job = store.create({ request: parsed.request, direction: 'outbound' });
    const wantsWait = req.query.wait === '1' || req.body.wait === true;
    const waitSeconds = Math.min(Number(req.query.timeout ?? req.body.timeout ?? 120) || 120, 180);
    const dryRun = req.query.dry_run === '1' || req.body.dry_run === true;

    if (dryRun) {
      store.update(job.id, {
        status: 'queued',
        dry_run: true,
        error: 'dry_run: no call was placed.',
      });
      return res.status(202).json({
        call_id: job.id,
        status: 'queued',
        dry_run: true,
        detail: 'No call placed. POST /voice/outbound?call_id=<id> and connect a relay to run this job.',
        result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
      });
    }

    if (!callQueue.reserve(job.id)) {
      store.update(job.id, { status: 'queued', queued_at: new Date().toISOString() });
      queueWaiting.push(job.id);
      return res.status(202).json({
        call_id: job.id,
        status: 'queued',
        queue_position: queueWaiting.length,
        detail: `At most ${config.maxConcurrentCalls} calls run at once; this one starts when a slot frees.`,
        result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
      });
    }

    try {
      const call = await dialer.placeOutboundCall(job);
      store.update(job.id, { status: 'dialing', twilio: { call_sid: call.sid } });
    } catch (err) {
      callQueue.release(job.id);
      logger.error(`[api] could not place call ${job.id}: ${err.message}`);
      store.update(job.id, { status: 'failed', error: err.message });
      return res.status(502).json({
        call_id: job.id,
        status: 'failed',
        error: err.message,
        hint: 'Check Twilio credentials, the owned number, and that PUBLIC_BASE_URL is a public https URL.',
      });
    }

    if (!wantsWait) {
      return res.status(202).json({
        call_id: job.id,
        status: 'dialing',
        result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
        page_url: `${config.publicBaseUrl}/r/${job.id}`,
        poll_after_seconds: 5,
      });
    }

    const finished = await waitForResult(job.id, waitSeconds * 1000);
    if (!finished?.result) {
      return res.status(202).json({
        call_id: job.id,
        status: finished?.status ?? 'in_progress',
        detail: `No result after ${waitSeconds}s. Keep polling.`,
        result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
      });
    }
    return res.status(200).json(finished.result);
  });

  app.get('/api/suppression', requireApiKey, (_req, res) => {
    res.json({ count: suppression.list().length, entries: suppression.list() });
  });

  app.post('/api/suppression', requireApiKey, (req, res) => {
    if (!req.body?.number) return res.status(400).json({ error: 'invalid_request', details: ['`number` is required.'] });
    return res.status(201).json(suppression.add(req.body.number, req.body.reason));
  });

  app.delete('/api/suppression/:number', requireApiKey, (req, res) => {
    const removed = suppression.remove(req.params.number);
    return removed ? res.json({ removed: true }) : res.status(404).json({ error: 'not_found' });
  });

  /** Call the same number again with the same request, as a new call. */
  app.post('/api/calls/:id/retry', requireApiKey, async (req, res) => {
    const previous = store.get(req.params.id);
    if (!previous) return res.status(404).json({ error: 'not_found' });
    if (!previous.request) return res.status(409).json({ error: 'no_request' });

    const job = store.create({ request: previous.request, direction: 'outbound', retry_of: previous.id });
    if (!callQueue.reserve(job.id)) {
      queueWaiting.push(job.id);
      store.update(job.id, { status: 'queued' });
      return res.status(202).json({ call_id: job.id, status: 'queued', retry_of: previous.id });
    }
    try {
      const call = await dialer.placeOutboundCall(job);
      store.update(job.id, { status: 'dialing', twilio: { call_sid: call.sid } });
      return res.status(202).json({ call_id: job.id, status: 'dialing', retry_of: previous.id });
    } catch (err) {
      callQueue.release(job.id);
      store.update(job.id, { status: 'failed', error: err.message });
      return res.status(502).json({ call_id: job.id, status: 'failed', error: err.message });
    }
  });

  /**
   * A person wants to take over a live call. The agent is told, so it can say
   * so out loud; the audio bridge itself needs Twilio conference minutes, which
   * this build does not spend.
   */
  app.post('/api/calls/:id/takeover', requireApiKey, (req, res) => {
    const session = liveSessions.get(req.params.id);
    if (!session) return res.status(409).json({ error: 'not_live', detail: 'That call is not in progress.' });
    session.injectContext(
      'The person who asked for this call wants to speak directly. Tell them a person will join shortly, then stop negotiating and wait.',
    );
    return res.json({
      handoff_requested: true,
      call_id: req.params.id,
      detail: 'The agent has been told. Bridging the audio needs Twilio conference minutes, which this build does not buy.',
    });
  });

  app.post('/api/calls/:id/context', requireApiKey, (req, res) => {
    const session = liveSessions.get(req.params.id);
    if (!session) return res.status(409).json({ error: 'not_live', detail: 'That call is not in progress.' });
    const note = req.body?.note;
    if (!note) return res.status(400).json({ error: 'invalid_request', details: ['`note` is required.'] });
    session.injectContext(note);
    return res.json({ injected: true, call_id: req.params.id });
  });

  app.get('/api/calls', requireApiKey, (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 25) || 25, 100);
    const calls = store.list(limit).map((job) => ({
      call_id: job.id,
      status: job.status,
      direction: job.direction,
      to: job.request?.to ?? null,
      created_at: job.created_at,
      outcome: job.result?.outcome ?? null,
      result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
    }));
    res.json({ count: calls.length, calls });
  });

  app.get('/api/calls/:id', requireApiKey, async (req, res) => {
    const job = store.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'not_found' });

    if (req.query.wait === '1' && !job.result) {
      const waitSeconds = Math.min(Number(req.query.timeout ?? 60) || 60, 180);
      await waitForResult(job.id, waitSeconds * 1000);
    }

    const current = store.get(job.id);
    res.json({
      call_id: current.id,
      status: current.status,
      direction: current.direction,
      request: current.request,
      result: current.result,
      transcript: current.transcript,
      error: current.error ?? null,
      page_url: `${config.publicBaseUrl}/r/${current.id}`,
    });
  });

  app.get('/api/calls/:id/result', requireApiKey, (req, res) => {
    const job = store.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'not_found' });
    if (!job.result) return res.status(409).json({ error: 'not_ready', status: job.status });
    return res.json(job.result);
  });

  // ---- pages ----

  // The browser demo is a static page that runs the same session engine on the
  // visitor's own key. Only these three mounts are public: the repo root also
  // holds .env on a running install.
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  app.use('/web', express.static(path.join(root, 'web')));
  app.use('/src', express.static(path.join(root, 'src')));
  app.get('/demo', (_req, res) => res.sendFile(path.join(root, 'index.html')));

  app.get('/', (_req, res) => {
    res.type('html').send(indexPage({ runtime, calls: store.list(25), baseUrl: config.publicBaseUrl }));
  });

  app.get('/live', (_req, res) => {
    const active = store.list(50).filter((job) => ['queued', 'dialing', 'in_progress'].includes(job.status));
    res.type('html').send(liveIndexPage({ calls: active.length ? active : store.list(10) }));
  });

  app.get('/live/:id', (req, res) => {
    const job = store.get(req.params.id);
    if (!job) return res.status(404).type('html').send(notFoundPage('Call'));
    return res.type('html').send(livePage({ job }));
  });

  app.get('/r/:id', (req, res) => {
    const job = store.get(req.params.id);
    if (!job) return res.status(404).type('html').send(notFoundPage('Call'));
    return res.type('html').send(resultPage({ job, runtime }));
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true, ...runtime }));

  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));

  app.use((err, _req, res, _next) => {
    logger.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'internal_error', detail: err.message });
  });

  /** Live sessions by call id, so an API call can steer a call in progress. */
  const liveSessions = new Map();

  function attach(httpServer) {
    return attachRelayServer(httpServer, { config, store, createAgent, logger, liveSessions });
  }

  return { app, store, llm, dialer, runtime, attach, waitForResult, createAgent, onFinished, suppression, liveSessions };
}
