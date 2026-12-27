import fs from 'node:fs';
import path from 'node:path';

/**
 * Record a call, replay it later.
 *
 * A recording holds everything that came from outside the program: the frames
 * Conversation Relay sent, and the replies the model produced. Replaying feeds
 * those back through the same session, agent and result code with no phone and
 * no model call, so a change can be checked against a conversation that already
 * happened. That is what makes every later change cheap.
 */
export class Recorder {
  constructor({ callId, request }) {
    this.callId = callId;
    this.request = request;
    this.startedAt = new Date().toISOString();
    this.frames = [];
    this.llm = [];
  }

  frame(direction, message) {
    this.frames.push({ dir: direction, at: Date.now(), message });
  }

  /** Wrap a model client so its replies are recorded as they are produced. */
  wrapLLM(llm) {
    const record = (kind, result) => this.llm.push({ kind, ...result });
    return {
      provider: llm.provider,
      model: llm.model,
      usage: llm.usage,
      async stream(args) {
        const reply = await llm.stream(args);
        record('stream', { text: reply.text, toolCalls: reply.toolCalls });
        return reply;
      },
      async complete(args) {
        const reply = await llm.complete(args);
        record('complete', { text: reply.text, toolCalls: reply.toolCalls });
        return reply;
      },
    };
  }

  finish({ transcript, result, reason }) {
    return {
      version: 1,
      call_id: this.callId,
      request: this.request,
      started_at: this.startedAt,
      ended_at: new Date().toISOString(),
      end_reason: reason ?? null,
      frames: this.frames,
      llm: this.llm,
      expected: { transcript, result },
    };
  }

  save(dir, recording) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${this.callId}.json`);
    fs.writeFileSync(file, JSON.stringify(recording, null, 2));
    return file;
  }
}

export function loadRecording(file) {
  const recording = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (recording.version !== 1) throw new Error(`Unsupported recording version: ${recording.version}`);
  return recording;
}

/** A model client that replays recorded replies in order and refuses to invent one. */
export function createReplayLLM(recorded = []) {
  const queue = [...recorded];
  const take = (kind) => {
    const next = queue.shift();
    if (!next) throw new Error(`Recording ran out of model replies (needed a ${kind}).`);
    if (next.kind !== kind) throw new Error(`Recording has a ${next.kind} reply where a ${kind} was expected.`);
    return { text: next.text ?? '', toolCalls: next.toolCalls ?? [], usage: { prompt_tokens: 0, completion_tokens: 0 } };
  };
  return {
    provider: 'replay',
    model: 'replay',
    usage: { prompt_tokens: 0, completion_tokens: 0 },
    async stream({ onToken }) {
      const reply = take('stream');
      for (const chunk of reply.text.match(/\S+\s*/g) ?? []) onToken?.(chunk);
      return reply;
    },
    async complete() {
      return take('complete');
    },
    remaining: () => queue.length,
  };
}

/**
 * Replay a recording through the live session code.
 * Returns { result, transcript, outbound, mismatches }.
 */
export async function replayRecording(recording, { store, createAgent, config, logger = console }) {
  const job = store.create({ request: recording.request, direction: 'outbound' });
  const agent = await createAgent(job);
  const llm = createReplayLLM(recording.llm);
  agent.llm = llm;

  const outbound = [];
  const sink = {
    send(message) {
      outbound.push(message);
    },
    sendDigits(digits) {
      outbound.push({ type: 'sendDigits', digits });
    },
    end(handoff) {
      outbound.push({ type: 'end', handoff });
    },
    close() {},
  };

  const { CallSession } = await import('./relay/session.js');
  const session = new CallSession({
    job,
    agent,
    llm,
    sink,
    config,
    store,
    logger,
    onFinished: async () => {},
  });

  await session.start();
  for (const frame of recording.frames) {
    const message = frame.message;
    if (frame.dir !== 'in') continue;
    if (message.type === 'prompt') {
      if (message.last === false || message.turnState === 'start' || message.turnState === 'interim') {
        session.onPartial?.(message.voicePrompt, message.turnState);
        continue;
      }
      await session.onPrompt(message.voicePrompt);
    } else if (message.type === 'interrupt') {
      session.onInterrupt({ utteranceUntilInterrupt: message.utteranceUntilInterrupt });
    } else if (message.type === 'dtmf') {
      session.onDtmf(message.digit);
    }
  }
  if (!session.finished) await session.finish(recording.end_reason ?? 'replay_end');

  const result = store.get(job.id).result;
  const mismatches = compareToExpected(recording.expected, { transcript: session.transcript, result });
  return { result, transcript: session.transcript, outbound, mismatches };
}

function compareToExpected(expected, actual) {
  const mismatches = [];
  if (!expected) return mismatches;

  const expectedResult = expected.result ?? {};
  const got = actual.result ?? {};
  for (const field of ['outcome', 'status', 'success', 'objective', 'language']) {
    if (expectedResult[field] !== got[field]) {
      mismatches.push({ field, expected: expectedResult[field], actual: got[field] });
    }
  }
  for (const field of ['reference', 'date', 'time', 'party_size', 'name']) {
    const a = expectedResult.confirmation?.[field] ?? null;
    const b = got.confirmation?.[field] ?? null;
    if (a !== b) mismatches.push({ field: `confirmation.${field}`, expected: a, actual: b });
  }

  const expectedTurns = expected.transcript ?? [];
  if (expectedTurns.length !== actual.transcript.length) {
    mismatches.push({ field: 'transcript.length', expected: expectedTurns.length, actual: actual.transcript.length });
  } else {
    expectedTurns.forEach((turn, index) => {
      const got = actual.transcript[index];
      if (turn.role !== got.role || turn.text !== got.text) {
        mismatches.push({ field: `transcript[${index}]`, expected: `${turn.role}: ${turn.text}`, actual: `${got.role}: ${got.text}` });
      }
    });
  }
  return mismatches;
}
