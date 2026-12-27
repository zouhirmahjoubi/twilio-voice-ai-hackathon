#!/usr/bin/env node
/**
 * Replay a recorded call through the live code, with no phone and no model.
 *
 *   RECORD_CALLS=1 npm start          # calls are then saved under data/recordings
 *   npm run replay -- data/recordings/call_abc.json
 *
 * Exits 0 when the replay matches the recording, 1 when it does not, so CI can
 * run it.
 */
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';
import { loadRecording, replayRecording } from '../src/recording.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/replay.mjs <recording.json>');
  process.exit(2);
}

const quiet = { log() {}, warn() {}, error() {} };
const recording = loadRecording(file);
const store = createStore({ dataDir: null });
const { createAgent } = createApp({ config: { ...config, dataDir: null }, logger: quiet, store });

const { result, transcript, mismatches } = await replayRecording(recording, {
  store,
  createAgent,
  config: { ...config, callTimeoutSeconds: 600 },
  logger: quiet,
});

console.log(`Replayed ${file} (${recording.frames.length} frames, ${recording.llm.length} model replies)`);
console.log(`  outcome : ${result?.outcome}  success: ${result?.success}`);
console.log(`  reference: ${result?.confirmation?.reference ?? '-'}  time: ${result?.confirmation?.time ?? '-'}`);
console.log(`  turns   : ${transcript.length}`);

if (mismatches.length === 0) {
  console.log('  match   : identical to the recording');
  process.exit(0);
}

console.log(`  match   : ${mismatches.length} difference(s)`);
for (const mismatch of mismatches) {
  console.log(`    - ${mismatch.field}: expected ${JSON.stringify(mismatch.expected)}, got ${JSON.stringify(mismatch.actual)}`);
}
process.exit(1);
