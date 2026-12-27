import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { config as baseConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createMockLLM } from '../src/mock-llm.js';
import { createOutboundAgent } from '../src/agents/outbound.js';
import { CallSession } from '../src/relay/session.js';
import { Recorder, loadRecording, replayRecording } from '../src/recording.js';
import { parseCallRequest } from '../src/result.js';

const quiet = { log() {}, warn() {}, error() {} };
const config = { ...baseConfig, callTimeoutSeconds: 600 };

class CaptureSink {
  constructor() {
    this.messages = [];
    this.pending = '';
    this.onTurn = null;
  }
  send(message) {
    this.messages.push(message);
    if (message.type === 'text') {
      this.pending += message.token ?? '';
      if (message.last) {
        const turn = this.pending.trim();
        this.pending = '';
        if (turn) queueMicrotask(() => this.onTurn?.(turn));
      }
    }
  }
  sendDigits() {}
  end() {}
  close() {}
}

/** Run one call with a scripted model, recording it, and return the recording. */
async function recordOneCall() {
  const store = createStore({ dataDir: null });
  const request = parseCallRequest({
    to: '+14155550123',
    objective: 'book_table',
    business: { name: 'Chez Amine' },
    details: { party_size: 2, date: '2027-01-02', time: '20:00', name: 'Zouhir' },
  }).request;
  const job = store.create({ request, direction: 'outbound' });

  const recorder = new Recorder({ callId: job.id, request });
  const llm = recorder.wrapLLM(createMockLLM());
  const agent = createOutboundAgent({ job, llm, config, onFinished: async () => {}, logger: quiet });
  const sink = new CaptureSink();

  const session = new CallSession({
    job,
    agent,
    llm,
    sink,
    config,
    store,
    logger: quiet,
    onFinished: async (result) => {
      recorder.finish({ transcript: session.transcript, result, reason: 'scripted' });
    },
  });

  const lines = [
    'Chez Amine, good evening.',
    'Two at eight on Saturday? Yes, we have it. And the name?',
    'Table for two, Saturday at eight, under Zouhir. Your reference is R four four seven one.',
    "Yes, that's right.",
  ];
  let index = 0;
  sink.onTurn = async (agentTurn) => {
    recorder.frame('out', { type: 'text', token: agentTurn, last: true });
    const next = lines[index++];
    if (!next) return;
    recorder.frame('in', { type: 'prompt', voicePrompt: next, last: true, turnState: 'end' });
    await session.onPrompt(next);
  };

  await session.start();
  const deadline = Date.now() + 5000;
  while (!session.finished && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const result = store.get(job.id).result;
  return recorder.finish({ transcript: session.transcript, result, reason: 'scripted' });
}

test('a recorded call replays to the same result with no model and no phone', async () => {
  const recording = await recordOneCall();
  assert.equal(recording.expected.result.outcome, 'confirmed');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'callrelay-'));
  const file = path.join(dir, 'call.json');
  fs.writeFileSync(file, JSON.stringify(recording));

  const store = createStore({ dataDir: null });
  const { createApp } = await import('../src/app.js');
  const { createAgent } = createApp({ config: { ...config, dataDir: null }, logger: quiet, store });

  const replayed = await replayRecording(loadRecording(file), { store, createAgent, config, logger: quiet });
  assert.deepEqual(replayed.mismatches, []);
  assert.equal(replayed.result.outcome, 'confirmed');
  assert.equal(replayed.result.confirmation.reference, 'R 4 4 7 1');
  assert.equal(replayed.transcript.length, recording.expected.transcript.length);
});

test('a replay reports a difference instead of hiding it', async () => {
  const recording = await recordOneCall();
  recording.expected.result.outcome = 'declined';

  const store = createStore({ dataDir: null });
  const { createApp } = await import('../src/app.js');
  const { createAgent } = createApp({ config: { ...config, dataDir: null }, logger: quiet, store });

  const replayed = await replayRecording(recording, { store, createAgent, config, logger: quiet });
  assert.ok(replayed.mismatches.length > 0);
  assert.equal(replayed.mismatches[0].field, 'outcome');
});
