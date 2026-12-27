#!/usr/bin/env node
/**
 * A stand-in for Twilio Conversation Relay, for local testing with no phone
 * number and no Twilio account. It opens the same WebSocket, sends the same
 * setup and prompt messages, and prints what the agent says back.
 *
 *   node scripts/fake-relay.mjs --create-job
 *   node scripts/fake-relay.mjs --call-id call_abc --say "Chez Amine, good evening."
 */
import WebSocket from 'ws';

const args = parseArgs(process.argv.slice(2));
const base = args.base ?? 'http://localhost:8080';
const wsUrl = args.ws ?? base.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws';
const utterances = toArray(args.say ?? args.utterance).length
  ? toArray(args.say ?? args.utterance)
  : [
      'Chez Amine, good evening.',
      'Two at eight on Friday? Yes, that works. And the name?',
      'Table for two, Friday eight pm, your reference is R four four seven one.',
    ];
const gap = Number(args.gap ?? 400);

let callId = args['call-id'];
if (!callId && args['create-job'] !== 'false') {
  callId = await createDryRunJob(base, args);
}
if (!callId) {
  console.error('No --call-id and could not create a job.');
  process.exit(1);
}

console.log(`[fake-relay] call ${callId} -> ${wsUrl}`);
const socket = new WebSocket(wsUrl);
let queue = [...utterances];
let buffer = '';
let pendingPrompt = null;

socket.on('open', () => {
  socket.send(
    JSON.stringify({
      type: 'setup',
      sessionId: 'VXfake',
      accountSid: 'ACfake',
      callSid: 'CAfake',
      from: '+15550000000',
      to: '+15551111111',
      direction: 'outbound',
      callType: 'PSTN',
      callStatus: 'IN_PROGRESS',
      customParameters: { call_id: callId, mode: 'outbound' },
    }),
  );
});

socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.type === 'text') {
    buffer += message.token ?? '';
    if (message.last) {
      console.log(`[agent] ${buffer.trim()}`);
      buffer = '';
      scheduleNext();
    }
    return;
  }
  if (message.type === 'sendDigits') {
    console.log(`[agent] pressed ${message.digits}`);
    return;
  }
  if (message.type === 'end') {
    console.log('[relay] session ended by the agent');
  }
});

socket.on('close', async () => {
  console.log('[relay] socket closed');
  const result = await fetch(`${base}/api/calls/${callId}`).then((r) => r.json());
  console.log(JSON.stringify(result.result ?? result, null, 2));
  process.exit(result.result?.outcome === 'confirmed' ? 0 : 2);
});

socket.on('error', (err) => {
  console.error('[relay] socket error:', err.message);
  process.exit(1);
});

function scheduleNext() {
  if (pendingPrompt) return;
  const next = queue.shift();
  if (next == null) return;
  pendingPrompt = setTimeout(() => {
    pendingPrompt = null;
    console.log(`[person] ${next}`);
    socket.send(JSON.stringify({ type: 'prompt', voicePrompt: next, last: true }));
  }, gap);
}

async function createDryRunJob(base, args) {
  const body = args.request
    ? JSON.parse(await (await import('node:fs/promises')).readFile(args.request, 'utf8'))
    : {
        to: '+14155550123',
        objective: 'book_table',
        business: { name: 'Chez Amine' },
        details: { party_size: 2, date: '2026-01-02', time: '20:00', name: 'Zouhir' },
        dry_run: true,
      };
  const res = await fetch(`${base}/api/calls?dry_run=1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.call_id) {
    console.error('[fake-relay] could not create a job:', JSON.stringify(json));
    process.exit(1);
  }
  console.log(`[fake-relay] created job ${json.call_id} (dry run, no call placed)`);
  return json.call_id;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) {
      out[key] = 'true';
    } else {
      out[key] = out[key] ? [...toArray(out[key]), next] : next;
      i += 1;
    }
  }
  return out;
}

function toArray(value) {
  if (value == null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}
