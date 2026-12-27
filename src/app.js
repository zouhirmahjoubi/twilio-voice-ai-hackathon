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
import { languageProfile, LANGUAGES, AUTO_LANGUAGE } from './languages.js';
import { parseCallRequest, normalizeResult } from './result.js';
import { compilePlan } from './plan.js';
import { normalizeTargets, createChain, nextStep, rowForJob, CHAIN_MAX_TARGETS } from './chain.js';
import { callsToCsv, chainToCsv } from './table.js';
import { usageToday, spendCheck, findDuplicate } from './guard.js';
import { purgeExpired, deleteCall } from './retention.js';
import { statusReport, statusPage } from './status.js';
import { comparisonRow, compare, COMPARE_BY } from './compare.js';
import { applyRecipe, listRecipes } from './recipes.js';
import { RESULT_SCHEMA, RESULT_SCHEMA_VERSION } from './schema.js';
import { reliabilityFor, orderByReliability } from './reliability.js';
import { applyProfile } from './profiles.js';
import { indexPage, resultPage, notFoundPage, livePage, liveIndexPage } from './views/pages.js';
import { consolePage } from './views/app-page.js';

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
  const chains = new Map();
  // The kill switch and the spend meter live here, not in a database: this is a
  // demo service, and a flag that survives a restart is what env vars are for.
  let callsEnabled = config.callsEnabled !== false;
  const idempotency = new Map();

  /**
   * Put one job on the line: reserve a slot, dial, and say honestly what
   * happened. Shared by POST /api/calls and by each call a chain makes.
   */
  async function dispatchCall(job) {
    if (!callQueue.reserve(job.id)) {
      store.update(job.id, { status: 'queued', queued_at: new Date().toISOString() });
      queueWaiting.push(job.id);
      return { status: 'queued', queue_position: queueWaiting.length };
    }
    try {
      const call = await dialer.placeOutboundCall(job);
      store.update(job.id, { status: 'dialing', twilio: { call_sid: call.sid } });
      return { status: 'dialing', call };
    } catch (err) {
      callQueue.release(job.id);
      logger.error(`[api] could not place call ${job.id}: ${err.message}`);
      store.update(job.id, { status: 'failed', error: err.message });
      return { status: 'failed', error: err.message };
    }
  }

  /**
   * Start the next call in a chain. Suppressed numbers are skipped and said to
   * be skipped; nothing is silently dropped.
   */
  async function startChainCall(chain) {
    while (chain.current < chain.targets.length) {
      const target = chain.targets[chain.current];
      const blocked = suppression.has(target.to);
      if (blocked) {
        chain.rows.push({
          index: chain.current,
          to: target.to,
          label: target.label,
          call_id: null,
          status: 'skipped',
          outcome: null,
          success: null,
          fields: null,
          minutes: null,
          cost_usd: null,
          recording_url: null,
          error: `on the do-not-call list (${blocked.reason})`,
        });
        chain.current += 1;
        continue;
      }
      const job = store.create({
        request: { ...chain.request, to: target.to },
        direction: 'outbound',
        chain_id: chain.id,
        chain_index: chain.current,
        label: target.label,
      });
      chain.rows.push(rowForJob(job, null));
      chain.updated_at = new Date().toISOString();
      if (chain.dry_run) {
        store.update(job.id, { status: 'queued', dry_run: true, error: 'dry_run: no call was placed.' });
        return job;
      }
      const placed = await dispatchCall(job);
      chain.rows[chain.rows.length - 1] = rowForJob(store.get(job.id) ?? job, null);
      chain.updated_at = new Date().toISOString();
      return job;
    }
    return null;
  }

  /** A call in a chain finished: fill its row and decide whether to dial the next. */
  function advanceChain(job, result) {
    const chain = chains.get(job.chain_id);
    if (!chain) return;
    const row = chain.rows.find((r) => r.call_id === job.id);
    if (row) Object.assign(row, rowForJob(store.get(job.id) ?? job, result));
    const step = nextStep(chain, { result });
    chain.updated_at = new Date().toISOString();
    if (step.action === 'stop') {
      chain.status = step.reason === 'complete' ? 'done' : 'exhausted';
      chain.stop_reason = step.reason;
      if (step.reason === 'complete') chain.winner_call_id = job.id;
      return;
    }
    chain.current = step.index;
    startChainCall(chain).catch((err) => {
      logger.error(`[chain] could not start the next call: ${err.message}`);
      chain.status = 'failed';
      chain.error = err.message;
    });
  }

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
  const startedAt = new Date().toISOString();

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
    if (job.chain_id) advanceChain(job, result);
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
  function voiceFor(language, request = null) {
    if (request?.language === AUTO_LANGUAGE) {
      // The recogniser classifies each utterance and tags every prompt with the
      // language it heard; the session switches the voice to match.
      return {
        ttsProvider: language.ttsProvider,
        voice: language.voice,
        transcriptionProvider: language.transcriptionProvider,
        speechModel: language.speechModel,
        ttsLanguage: language.bcp47,
        transcriptionLanguage: 'multi',
        failover: language.failover ? { code: language.bcp47, ...language.failover } : null,
      };
    }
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
        voice: voiceFor(language, job.request),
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
        voice: voiceFor(language, job.request),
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
    const withProfile = applyProfile(req.body ?? {});
    if (!withProfile.ok) return res.status(400).json({ error: 'invalid_request', details: withProfile.errors });
    const withRecipe = applyRecipe(withProfile.body);
    if (!withRecipe.ok) return res.status(400).json({ error: 'invalid_request', details: withRecipe.errors });
    const parsed = parseCallRequest(withRecipe.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: 'invalid_request', details: parsed.errors });
    }

    if (!callsEnabled) {
      return res.status(503).json({
        error: 'calls_disabled',
        detail: 'The kill switch is on: no new calls are placed. POST /api/kill-switch {enabled: true} to allow them again.',
      });
    }

    const usage = usageToday(store.list(300));
    const spend = spendCheck(usage, config.dailySpendCapUsd);
    if (!spend.allowed && req.body.force !== true) {
      return res.status(402).json({ error: 'spend_cap_reached', detail: spend.reason, usage: spend.usage, cap_usd: spend.cap_usd });
    }

    const idempotencyKey = String(req.get('idempotency-key') ?? req.body.idempotency_key ?? '').trim();
    if (idempotencyKey) {
      const seen = idempotency.get(idempotencyKey);
      const existing = seen ? store.get(seen) : null;
      if (existing) {
        return res.status(200).json({
          call_id: existing.id,
          status: existing.status,
          idempotent_replay: true,
          detail: 'This Idempotency-Key was already used; here is that call.',
          result_url: `${config.publicBaseUrl}/api/calls/${existing.id}`,
          result: existing.result ?? null,
        });
      }
    }

    const duplicate = findDuplicate(store.list(300), {
      to: parsed.request.to,
      objective: parsed.request.objective,
      windowMinutes: config.duplicateWindowMinutes,
    });
    if (duplicate && req.body.force !== true && req.body.allow_duplicate !== true) {
      return res.status(409).json({
        error: 'duplicate_call',
        detail: `This number was called with the same objective ${duplicate.minutes_ago} minutes ago (${duplicate.call_id}). Pass allow_duplicate: true if you mean it.`,
        existing: duplicate,
      });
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

    // The client's choice wins; otherwise the service default decides whether the
    // opening says the call is transcribed.
    if (parsed.request.recording_notice == null) {
      parsed.request.recording_notice = config.recordingNoticeDefault === true;
    }
    const job = store.create({ request: parsed.request, direction: 'outbound' });
    if (idempotencyKey) idempotency.set(idempotencyKey, job.id);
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

    const placed = await dispatchCall(job);
    if (placed.status === 'queued') {
      return res.status(202).json({
        call_id: job.id,
        status: 'queued',
        queue_position: placed.queue_position,
        detail: `At most ${config.maxConcurrentCalls} calls run at once; this one starts when a slot frees.`,
        result_url: `${config.publicBaseUrl}/api/calls/${job.id}`,
      });
    }
    if (placed.status === 'failed') {
      return res.status(502).json({
        call_id: job.id,
        status: 'failed',
        error: placed.error,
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

  /**
   * One objective, several numbers. Calls run in order and stop at the first
   * complete result.
   */
  app.post('/api/chains', requireApiKey, async (req, res) => {
    const targets = normalizeTargets(req.body?.targets);
    if (!targets.ok) return res.status(400).json({ error: 'invalid_request', details: targets.errors });

    const { targets: _ignored, must_have: mustHave, ...body } = req.body ?? {};
    const parsed = parseCallRequest({ ...body, to: targets.targets[0].to });
    if (!parsed.ok) return res.status(400).json({ error: 'invalid_request', details: parsed.errors });
    const { to: _firstTarget, ...request } = parsed.request;

    const dryRun = req.query.dry_run === '1' || req.body.dry_run === true;
    const compareBy = req.body.compare_by ?? null;
    if (compareBy != null && !COMPARE_BY.includes(String(compareBy))) {
      return res.status(400).json({ error: 'invalid_request', details: [`\`compare_by\` must be one of ${COMPARE_BY.join(', ')}.`] });
    }
    const chain = createChain({
      request,
      targets: targets.targets,
      mustHave: Array.isArray(mustHave) ? mustHave.map(String) : [],
      dryRun,
    });
    chain.compare_by = compareBy ? String(compareBy) : null;
    if (req.body.prefer_reliable === true) {
      chain.targets = orderByReliability(chain.targets, reliabilityFor(store.list(300)));
      chain.ordered_by_reliability = true;
    }
    chains.set(chain.id, chain);

    const job = await startChainCall(chain);
    if (!chain.dry_run && chain.status === 'running' && chain.rows.every((r) => r.status === 'failed')) {
      chain.status = 'failed';
    }
    return res.status(chain.status === 'failed' ? 502 : 202).json({
      chain_id: chain.id,
      status: chain.status,
      dry_run: chain.dry_run || undefined,
      first_call_id: job?.id ?? null,
      targets: chain.rows,
      must_have: chain.must_have,
      detail: chain.note ?? `Calls ${chain.targets.length} numbers in order and stops at the first complete result. At most ${CHAIN_MAX_TARGETS}.`,
      table_url: `${config.publicBaseUrl}/api/chains/${chain.id}/table.csv`,
      result_url: `${config.publicBaseUrl}/api/chains/${chain.id}`,
    });
  });

  app.get('/api/chains', requireApiKey, (_req, res) => {
    res.json({
      count: chains.size,
      chains: [...chains.values()].map((chain) => ({
        chain_id: chain.id,
        status: chain.status,
        stop_reason: chain.stop_reason ?? null,
        targets: chain.targets.length,
        created_at: chain.created_at,
      })),
    });
  });

  app.get('/api/chains/:id', requireApiKey, (req, res) => {
    const chain = chains.get(req.params.id);
    if (!chain) return res.status(404).json({ error: 'not_found' });
    const winner = chain.winner_call_id ? store.get(chain.winner_call_id) : null;
    return res.json({
      chain_id: chain.id,
      status: chain.status,
      stop_reason: chain.stop_reason ?? null,
      must_have: chain.must_have,
      request: chain.request,
      targets: chain.rows,
      comparison: chain.compare_by
        ? compare(
            chain.rows
              .filter((row) => row.call_id)
              .map((row) => {
                const job = store.get(row.call_id);
                return comparisonRow(job ?? { id: row.call_id, request: { to: row.to }, label: row.label }, job?.result ?? null);
              }),
            { by: chain.compare_by },
          )
        : null,
      winner: winner?.result ?? null,
      winner_call_id: chain.winner_call_id,
    });
  });

  app.get('/api/chains/:id/table.csv', requireApiKey, (req, res) => {
    const chain = chains.get(req.params.id);
    if (!chain) return res.status(404).type('text/plain').send('not found\n');
    res.type('text/csv').send(chainToCsv(chain));
  });

  /** One row per call, for a spreadsheet. */
  app.get('/api/table.csv', requireApiKey, (_req, res) => {
    res.type('text/csv').send(callsToCsv(store.list(200)));
  });

  /**
   * Intent in, plan out. No call, no cost: this is what the agent would say,
   * think, stop on and return, before anything is dialled.
   */
  app.post('/api/plan', requireApiKey, (req, res) => {
    const withProfile = applyProfile(req.body ?? {});
    if (!withProfile.ok) return res.status(400).json({ error: 'invalid_request', details: withProfile.errors });
    const withRecipe = applyRecipe(withProfile.body);
    if (!withRecipe.ok) return res.status(400).json({ error: 'invalid_request', details: withRecipe.errors });
    const parsed = parseCallRequest(withRecipe.body);
    if (!parsed.ok) return res.status(400).json({ error: 'invalid_request', details: parsed.errors });
    const language = languageProfile(parsed.request.language);
    const plan = compilePlan({
      request: parsed.request,
      today: new Date().toISOString().slice(0, 10),
      language,
    });
    res.json({
      request: parsed.request,
      plan,
      note: 'No call was placed and nothing was spent. POST /api/calls with the same body to dial it.',
    });
  });

  /** Which numbers answer, from the calls this process remembers. */
  app.get('/api/reliability', requireApiKey, (_req, res) => {
    const numbers = reliabilityFor(store.list(300));
    res.json({ count: numbers.length, numbers });
  });

  /** The published result contract, for anyone writing a client. */
  app.get('/api/schema', (_req, res) => {
    res.json({ version: RESULT_SCHEMA_VERSION, schema: RESULT_SCHEMA });
  });

  /** The named recipes: a starting point for a caller who knows what they want. */
  app.get('/api/recipes', requireApiKey, (_req, res) => {
    res.json({ count: listRecipes().length, recipes: listRecipes() });
  });

  /** One flag, and no new call is placed. The fastest way to stop a loop. */
  app.post('/api/kill-switch', requireApiKey, (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ error: 'invalid_request', details: ['`enabled` must be true or false.'] });
    }
    callsEnabled = req.body.enabled;
    logger.warn(`[guard] calls ${callsEnabled ? 'enabled' : 'DISABLED'} by the kill switch`);
    res.json({ calls_enabled: callsEnabled });
  });

  /** Minutes and dollars spent today, against the cap. */
  app.get('/api/usage', requireApiKey, (_req, res) => {
    const usage = usageToday(store.list(300));
    res.json({
      ...usage,
      calls_enabled: callsEnabled,
      cap_usd: config.dailySpendCapUsd || null,
      remaining_usd:
        config.dailySpendCapUsd > 0 ? Math.max(0, Math.round((config.dailySpendCapUsd - usage.estimated_usd) * 10000) / 10000) : null,
      note: 'Estimates from published list prices, for the calls this process still remembers.',
    });
  });

  /** Delete one call: transcript, result and any local recording. */
  app.delete('/api/calls/:id', requireApiKey, (req, res) => {
    const removed = deleteCall({ store, id: req.params.id, logger });
    if (!removed) return res.status(404).json({ error: 'not_found' });
    return res.json(removed);
  });

  /** Purge what is past RETENTION_DAYS. Runs once at startup too. */
  app.post('/api/maintenance/purge', requireApiKey, (_req, res) => {
    const outcome = purgeExpired({ store, olderThanDays: config.retentionDays, logger });
    res.json({ ...outcome, retention_days: config.retentionDays });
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

  /** Uptime, calls today, median response, last five outcomes. No transcripts. */
  app.get('/status', (_req, res) => {
    res.type('html').send(statusPage({ report: statusReport({ calls: store.list(200), startedAt, callsEnabled }) }));
  });

  app.get('/api/status', (_req, res) => {
    res.json(statusReport({ calls: store.list(200), startedAt, callsEnabled }));
  });

  /** The console: type a number, watch the call, see the result form. */
  app.get('/app', (_req, res) => {
    res.type('html').send(consolePage());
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
