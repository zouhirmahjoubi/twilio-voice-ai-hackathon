import { normalizeResult } from '../result.js';
import { decisionForError } from '../errors.js';
import {
  normalizeForSpeech,
  normalizeToken,
  isFarewell,
  isHoldPhrase,
  isAgreement,
  isDisagreement,
  closingLine,
} from '../speech.js';
import { unsupportedClaims, readBackLine } from '../guardrails.js';
import { applyPronunciation } from '../pronounce.js';
import { checkCommitment, approvalLine } from '../approval.js';
import { classifyAnswer, branchPlan, voicemailLine } from '../branch.js';
import { negotiationCheck } from '../negotiation.js';
import { AUTO_LANGUAGE, codeForTag, languageProfile } from '../languages.js';

/**
 * One live phone conversation.
 *
 * Transport-agnostic on purpose: the same session runs against Twilio
 * Conversation Relay over a WebSocket, and against the simulator in
 * scripts/simulate-call.mjs. The agent supplies the prompt, the tools and the
 * final extraction; the session owns turn-taking, latency, barge-in and the
 * structured result.
 */
export class CallSession {
  constructor({ job, agent, llm, sink, config, store, onFinished, logger = console, onError = null }) {
    this.job = job;
    this.id = job.id;
    this.agent = agent;
    this.llm = llm;
    this.transport = sink;
    this.config = config;
    this.store = store;
    this.onFinished = onFinished;
    this.logger = logger;
    this.onError = onError;

    this.messages = [{ role: 'system', content: agent.systemPrompt }];
    this.transcript = [];    this.startedAt = new Date().toISOString();
    this.endedAt = null;
    this.turnCount = 0;
    this.finished = false;
    this.activeController = null;
    this.idleTimer = null;
    this.idleNudges = 0;
    this.deadlineTimer = null;
    this.pendingResult = null;
    this.silenceBeforeTurn = false;
    // Read-back and the never-invent check both work on what was actually said.
    this.awaitingReadBack = false;
    this.readBackDone = false;
    this.guardrails = [];
    // With language: "auto" the recogniser says what it heard and the session
    // answers in that language, switching voice when it changes.
    this.branch = job.branch ?? null;
    this.requestedLanguage = job.request?.language ?? 'en';
    this.activeLanguage = this.requestedLanguage === AUTO_LANGUAGE ? null : this.requestedLanguage;
    // Model token counts are cumulative on the client; remember where this call started.
    this.usageAtStart = { ...(llm.usage ?? {}) };
    // Turns run one at a time. A caller who speaks twice while the model is
    // still answering must not get two overlapping replies, and the transcript
    // must stay in the order things were said.
    this.turnChain = Promise.resolve();
    this.timings = [];
    this.bridgeLines = ['Let me check that for you.', 'One second, let me look.', 'Bear with me a moment.'];

    // When TwiML already spoke the welcome greeting, Conversation Relay has
    // played it before this WebSocket exists. Put it in the history so the
    // model knows what it just said.
    if (job.greeting) {
      this.messages.push({ role: 'assistant', content: job.greeting });
      this.record('agent', job.greeting);
    }
  }

  async start() {
    this.store?.update(this.id, { status: 'in_progress', started_at: this.startedAt });
    if (!this.job.greeting && this.agent.greeting) this.say(this.agent.greeting);
    this.armIdleTimer();
    // A per-call budget, so an API caller can never leave a line open by accident.
    const budgetMinutes = this.job.request?.budget?.max_minutes;
    const budgetSeconds = budgetMinutes
      ? Math.min(budgetMinutes * 60, this.config.callTimeoutSeconds)
      : this.config.callTimeoutSeconds;
    this.deadlineTimer = setTimeout(() => {
      this.budgetHit = budgetMinutes ? 'max_minutes' : null;
      this.wrapUp('I have to let you go now. Thank you. Goodbye.');
    }, budgetSeconds * 1000);
    this.deadlineTimer.unref?.();
  }

  /** Caller finished a turn. Turns are queued so they never interleave. */
  onPrompt(text, meta = {}) {
    const utterance = String(text ?? '').trim();
    if (this.finished || !utterance) return this.turnChain;
    this.turnChain = this.turnChain.then(() => this.runTurn(utterance, meta)).catch((err) => {
      this.logger.error(`[call ${this.id}] turn chain error:`, err.message);
    });
    return this.turnChain;
  }

  async runTurn(utterance, meta = {}) {
    if (this.finished) return;
    this.followLanguage(meta.lang);
    this.clearIdle();
    this.idleNudges = 0;
    this.turnCount += 1;
    this.record('person', utterance);
    this.messages.push({ role: 'user', content: utterance });

    // The first thing said decides whether this is a person, a menu or a machine.
    if (!this.branch) {
      const branch = classifyAnswer({ answeredBy: this.job.twilio?.answered_by ?? null, firstPrompt: utterance });
      if (branch) this.takeBranch(branch);
    }

    // A price above the caller's ceiling is a decision for the caller, not for
    // the agent. Say so out loud, end the call, and report what needs approving.
    const commitment = checkCommitment(utterance, { maxPrice: this.job.request?.constraints?.max_price });
    if (commitment.blocked) {
      this.record('system', `approval needed: ${commitment.reason}`);
      this.pendingResult = {
        outcome: 'needs_approval',
        notes: commitment.reason,
        approval_required: {
          price: commitment.price,
          limit: commitment.limit,
          reason: commitment.reason,
          quote: commitment.price.quote,
        },
        extractionSource: 'approval_gate',
      };
      this.say(approvalLine(this.activeLanguage ?? this.requestedLanguage));
      await this.finish('needs_approval');
      return;
    }

    // Hold music and "please wait" announcements. A caller agent that sits on
    // hold silently burns minutes, so the wait has a ceiling.
    if (isHoldPhrase(utterance)) {
      this.holdStartedAt = this.holdStartedAt ?? Date.now();
      const waitedSeconds = Math.round((Date.now() - this.holdStartedAt) / 1000);
      if (waitedSeconds >= this.config.holdMaxSeconds) {
        this.budgetHit = 'hold_timeout';
        this.record('system', `held ${waitedSeconds}s, giving up`);
        await this.finish('hold_timeout');
        return;
      }
      this.say("Sure, I'll hold.");
      this.armIdleTimer();
      return;
    }
    this.holdStartedAt = null;

    // The agent read the arrangement back and is waiting for a yes.
    if (this.awaitingReadBack) {
      this.awaitingReadBack = false;
      if (isDisagreement(utterance)) {
        this.pendingResult = null;
        this.record('system', 'person corrected the read-back');
        this.messages.push({
          role: 'system',
          content: 'The person corrected the read-back. Ask what to change, then confirm the corrected arrangement.',
        });
      } else if (isAgreement(utterance)) {
        this.readBackDone = true;
        this.record('system', 'read-back confirmed by the person');
        this.say(closingLine(this.activeLanguage ?? this.requestedLanguage));
        await this.finish('read_back_confirmed');
        return;
      } else {
        // Neither a yes nor a correction: keep talking and read it back again
        // when the arrangement settles.
        this.pendingResult = null;
      }
    }

    if (this.turnCount > 24) {
      await this.wrapUp("I'm sorry, I have to end the call here. Thank you. Goodbye.");
      return;
    }

    const controller = new AbortController();
    this.activeController = controller;
    let spoke = false;
    const timing = { turn: this.turnCount, started_at: Date.now(), first_token_ms: null, finished_ms: null };

    // Conversation Relay has no "thinking" sound. If the model is slow, say
    // something short so the caller does not think the line dropped.
    const fillerTimer = setTimeout(() => {
      if (!spoke && !this.finished) this.say('One moment.');
    }, 900);

    try {
      const reply = await this.llm.stream({
        messages: this.buildMessages(),
        tools: this.agent.tools,
        signal: controller.signal,
        onToken: (token) => {
          if (this.finished) return;
          if (timing.first_token_ms == null) timing.first_token_ms = Date.now() - timing.started_at;
          // A name or address in another script is spoken in that language, even
          // in an English call: a mis-heard name is the whole failure.
          const lang = speechLangFor(token, this.activeLanguage ?? 'en');
          // Text-to-speech would read asterisks and hashes out loud.
          const clean = normalizeToken(token);
          if (!clean) return;
          spoke = true;
          clearTimeout(fillerTimer);
          const message = { type: 'text', token: clean, last: false, interruptible: true };
          if (lang) message.lang = lang;
          this.sink.send(message);
        },
      });

      clearTimeout(fillerTimer);
      timing.finished_ms = Date.now() - timing.started_at;
      this.timings.push(timing);
      if (this.finished) return;
      if (spoke) this.sink.send({ type: 'text', token: '', last: true });
      if (reply.text) {
        const spoken = cleanSpokenText(reply.text);
        this.record('agent', spoken);
        this.messages.push({ role: 'assistant', content: spoken });
      }

      // Never state a price, a time or availability nobody gave us.
      if (reply.text) {
        const unsupported = unsupportedClaims(spokenOrText(reply.text), { known: this.knownText() });
        if (unsupported.length) {
          this.guardrails.push(...unsupported);
          this.record('system', `guardrail: unsupported ${[...new Set(unsupported.map((c) => c.kind))].join(', ')}`, {
            claims: unsupported,
          });
          this.messages.push({
            role: 'system',
            content: `You said something nothing in this call supports (${unsupported
              .map((c) => c.text)
              .join('; ')}). Do not state it again. Ask the person instead.`,
          });
          this.say('Sorry, let me not guess on that. Let me check and come back to you.');
        }
      }

      const done = await this.runToolCalls(reply.toolCalls);
      if (done) return;

      // A closing line ends the call cleanly, instead of "bye" "bye" "bye".
      if (reply.text && isFarewell(reply.text) && !reply.toolCalls.length) {
        await this.finish('farewell');
        return;
      }
      this.armIdleTimer();
    } catch (err) {
      clearTimeout(fillerTimer);
      if (controller.signal.aborted) return; // caller barged in; their next turn carries the intent
      this.logger.error(`[call ${this.id}] turn failed:`, err.message);
      this.onError?.(err.code === 'rate_limited'
        ? 'The model provider is rate-limiting this key. Wait a minute, then start again.'
        : err.message);
      this.say('Sorry, I had trouble hearing that. Could you say it again?');
      this.armIdleTimer();
    } finally {
      if (this.activeController === controller) this.activeController = null;
    }
  }

  /**
   * The system prompt plus the last few turns. A phone call is short; sending
   * the whole history every turn grows the prompt and the latency with it.
   */
  buildMessages() {
    const [system, ...rest] = this.messages;
    return [system, ...rest.slice(-8)];
  }

  /** Caller started talking over us. Stop the model and stop the audio. */
  onInterrupt({ utteranceUntilInterrupt } = {}) {
    this.activeController?.abort();
    this.activeController = null;
    if (utteranceUntilInterrupt) {
      this.record('agent', String(utteranceUntilInterrupt), { interrupted: true });
    }
    this.logger.log(`[call ${this.id}] caller interrupted`);
  }

  /**
   * Put a note in front of the model without saying it out loud. The requester
   * can steer a live call ("the shop closes at six, do not offer later") without
   * interrupting the audio.
   */
  injectContext(note) {
    const text = String(note ?? '').trim();
    if (!text || this.finished) return false;
    this.messages.push({ role: 'system', content: `Context from the requester, do not read it aloud: ${text}` });
    this.record('system', `context injected: ${text}`);
    return true;
  }

  /** Swap the transport under a live session, for a reconnect. */
  set sink(next) {
    this.transport = next;
  }

  get sink() {
    return this.transport;
  }

  /** A partial transcript, kept for the log only. Never answered. */
  onPartial(text, state) {
    if (!text) return;
    this.lastPartial = { text: String(text), state: state ?? null, at: new Date().toISOString() };
  }

  onDtmf(digit) {
    this.dtmfPresses = (this.dtmfPresses ?? 0) + 1;
    this.record('person', `[keypress ${digit}]`, { dtmf: true });
    const max = this.job.request?.budget?.max_dtmf_presses;
    if (max && this.dtmfPresses > max) {
      this.budgetHit = 'max_dtmf_presses';
      this.finish('budget_dtmf');
    }
  }

  onError(message) {
    const decision = decisionForError(message);
    this.lastRelayError = decision;
    this.logger.warn(`[call ${this.id}] relay error: ${message} -> ${decision.decision}`);
    this.record('system', `${message} (${decision.decision})`);
  }

  /** Socket or call ended. */
  async onTransportClosed(reason = 'hangup') {
    await this.finish(reason);
  }

  say(text, extra = {}) {
    if (!text || this.finished) return;
    // The caller hears the normalised text; the transcript keeps what was meant,
    // so a human reading it later sees "AI assistant", not "A I assistant".
    const spokenText = applyPronunciation(text, this.job.request?.pronounce);
    this.sink.send({ type: 'text', token: normalizeForSpeech(spokenText), last: true, interruptible: true });
    this.record('agent', text, extra);
    this.messages.push({ role: 'assistant', content: text });
  }

  async wrapUp(line) {
    this.say(line);
    await this.finish('timeout');
  }

  /** Speech while a tool runs: three seconds of silence reads as a dropped line. */
  async withBridge(label, work) {
    let spoke = false;
    const timer = setTimeout(() => {
      if (this.finished) return;
      spoke = true;
      this.say(this.bridgeLines[0] ?? 'Let me check that for you.');
    }, 600);
    timer.unref?.();
    try {
      return await work();
    } finally {
      clearTimeout(timer);
      if (spoke) this.logger.log(`[call ${this.id}] bridged ${label}`);
    }
  }

  async runToolCalls(toolCalls = []) {
    for (const call of toolCalls) {
      let args = {};
      try {
        args = JSON.parse(call.arguments || '{}');
      } catch {
        this.logger.warn(`[call ${this.id}] could not parse tool arguments for ${call.name}`);
      }
      const handled = await this.withBridge(call.name, () =>
        this.agent.handleToolCall(call.name, args, { session: this }),
      );
      if (handled?.finish) {
        this.pendingResult = { ...(this.pendingResult ?? {}), ...args, extractionSource: 'tool_call' };
        // Read it back before agreeing: a mis-heard time is caught now, not in
        // the result JSON twenty minutes later.
        if (this.shouldReadBack(args)) {
          const line = readBackLine(args);
          if (line) {
            this.awaitingReadBack = true;
            this.say(line, { read_back: true });
            this.armIdleTimer();
            return true;
          }
        }
        if (handled.say) this.say(handled.say);
        await this.finish('tool_call');
        return true;
      }
      if (handled?.silent) {
        // Deliberate silence: agents that must fill every pause talk over people.
        this.record('system', 'stayed silent on purpose');
        this.armIdleTimer();
        return true;
      }
      if (handled?.say) this.say(handled.say);
      if (handled?.spoken) this.record('agent', handled.spoken);
    }
    return false;
  }

  /**
   * The person switched language. Say nothing about it, switch the voice and
   * tell the model which language to answer in.
   */
  followLanguage(tag) {
    if (this.requestedLanguage !== AUTO_LANGUAGE) return;
    const code = codeForTag(tag);
    if (!code || code === this.activeLanguage) return;
    this.activeLanguage = code;
    const profile = languageProfile(code);
    this.record('system', `heard ${profile.label}, answering in it`);
    this.messages.push({
      role: 'system',
      content: `The person is speaking ${profile.label}. Answer in ${profile.label}.`,
    });
    // Switch the voice mid-session; every language is already declared in TwiML.
    this.sink.send({ type: 'language', ttsLanguage: profile.bcp47, transcriptionLanguage: 'multi' });
  }

  /**
   * Switch to the sub-plan for what answered. A voicemail is not a
   * conversation: say one line, hang up, report it.
   */
  async takeBranch(branch) {
    this.branch = branch;
    const plan = branchPlan(branch, { language: this.activeLanguage ?? this.requestedLanguage });
    this.record('system', `branch: ${plan.name}`, { branch: plan.name });
    this.store?.update(this.id, { branch: plan.name });
    if (branch === 'voicemail') {
      this.pendingResult = {
        outcome: 'voicemail',
        notes: 'A voicemail answered. No message was left.',
        extractionSource: 'branch_voicemail',
      };
      this.say(voicemailLine(this.activeLanguage ?? this.requestedLanguage));
      await this.finish('voicemail');
      return;
    }
    this.messages.push({ role: 'system', content: plan.instruction });
    this.branchStopWhen = plan.stopWhen;
  }

  /** Is this finish worth a read-back? Only a real arrangement, only once. */
  shouldReadBack(args = {}) {
    if (this.config.readBackBeforeAgree === false) return false;
    if (this.job.request?.read_back === false) return false;
    if (this.readBackDone) return false;
    if (args.success === false) return false;
    return Boolean(args.time || args.date || args.party_size || args.reference);
  }

  /** Everything the agent may legitimately know: the request, and what was said to it. */
  knownText() {
    const request = this.job.request ?? {};
    const flat = (object) => Object.values(object ?? {}).map((value) => (value == null ? '' : String(value)));
    const said = this.transcript.filter((turn) => turn.role === 'person').map((turn) => turn.text);
    return [...flat(request.business), ...flat(request.details), ...said].filter(Boolean).join(' \n ');
  }

  armIdleTimer() {
    this.clearIdle();
    this.idleTimer = setTimeout(() => {
      if (this.finished) return;
      this.idleNudges += 1;
      if (this.idleNudges === 1) {
        this.say('Are you still there?');
        this.armIdleTimer();
      } else {
        this.finish('silence');
      }
    }, 12000);
    this.idleTimer.unref?.();
  }

  clearIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  record(role, text, extra = {}) {
    const entry = { role, text: String(text), at: new Date().toISOString(), ...extra };
    this.transcript.push(entry);
    this.store?.appendTranscript(this.id, entry);
    return entry;
  }

  async finish(reason = 'hangup') {
    if (this.finished) return this.job.result;
    this.finished = true;
    this.clearIdle();
    clearTimeout(this.deadlineTimer);
    this.activeController?.abort();
    this.endedAt = new Date().toISOString();

    // The trailing partial transcript arrives as the line drops and is often the
    // answer itself, so it joins the transcript before extraction.
    if (this.lastPartial?.text && !this.transcript.some((turn) => turn.text === this.lastPartial.text)) {
      this.record('person', this.lastPartial.text, { partial: true });
    }

    // Always finalize, even when finish_call already reported the outcome: the
    // extraction pass adds the summary, a confidence score, and a sanity check
    // on the dates the model thought it heard.
    let raw;
    try {
      raw = await this.agent.finalize({ transcript: this.transcript, reason, pending: this.pendingResult });
    } catch (err) {
      this.logger.error(`[call ${this.id}] extraction failed:`, err.message);
      raw = this.pendingResult ?? { outcome: 'incomplete', notes: `Could not extract a result: ${err.message}` };
    }

    const seconds = Math.max(
      0,
      Math.round((new Date(this.endedAt).getTime() - new Date(this.startedAt).getTime()) / 1000),
    );
    const result = normalizeResult(raw, {
      callId: this.id,
      status: statusFor(raw.outcome),
      objective: this.job.request?.objective ?? null,
      language: this.activeLanguage ?? (this.requestedLanguage === AUTO_LANGUAGE ? 'en' : this.requestedLanguage),
      transcript: this.transcript,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      seconds,
      direction: this.job.direction,
      usage: usageDelta(this.usageAtStart, this.llm.usage),
      twilio: this.job.twilio ?? {},
      model: this.llm.model,
      extractionSource: raw.extractionSource ?? 'transcript_extraction',
      request: this.job.request ?? null,
      budgetHit: this.budgetHit ?? null,
      guardrails: this.guardrails,
      branch: this.branch,
      negotiation: negotiationCheck(this.transcript, this.job.request?.negotiation ?? null),
      resultLanguage: this.job.request?.result_language ?? null,
      latency: summarizeLatency(this.timings),
      relayError: this.lastRelayError ?? null,
    });

    this.job.result = result;
    this.store?.update(this.id, {
      status: result.status,
      result,
      ended_at: this.endedAt,
      end_reason: reason,
    });

    this.sink.end?.({ reason, outcome: result.outcome });
    await this.onFinished?.(result, this.job);
    return result;
  }
}

/**
 * Models occasionally keep going after their own line and write the other
 * person's reply too. Only the first paragraph is ours to say.
 */
/** Which language a token should be spoken in, when it is not the session's. */
export function speechLangFor(token, sessionLanguage) {
  if (sessionLanguage === 'ar') return null;
  return /[\u0600-\u06FF]/.test(String(token ?? '')) ? 'ar-XA' : null;
}

function cleanSpokenText(text) {
  return String(text)
    .split(/\n\s*\n/)[0]
    .replace(/^\s*(AGENT|ASSISTANT)\s*:\s*/i, '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** p50 and p90 of time to first token, which is what a caller actually feels. */
export function summarizeLatency(timings = []) {
  const values = timings.map((t) => t.first_token_ms).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (values.length === 0) return { turns: 0, first_token_p50_ms: null, first_token_p90_ms: null };
  const at = (q) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return { turns: values.length, first_token_p50_ms: at(0.5), first_token_p90_ms: at(0.9) };
}

function usageDelta(start = {}, end = {}) {
  const prompt = (end.prompt_tokens ?? 0) - (start.prompt_tokens ?? 0);
  const completion = (end.completion_tokens ?? 0) - (start.completion_tokens ?? 0);
  if (prompt <= 0 && completion <= 0) return null;
  return { prompt_tokens: Math.max(0, prompt), completion_tokens: Math.max(0, completion) };
}

function statusFor(outcome) {
  switch (outcome) {
    case 'no_answer':
      return 'no_answer';
    case 'voicemail':
      return 'voicemail';
    case 'failed':
      return 'failed';
    default:
      return 'completed';
  }
}

/** The reply as it was spoken, for the guardrail check. */
function spokenOrText(text) {
  return String(text ?? '');
}
