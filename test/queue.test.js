import test from 'node:test';
import assert from 'node:assert/strict';
import { createCallQueue } from '../src/queue.js';

const quiet = { log() {}, warn() {}, error() {} };

test('a burst waits instead of failing', async () => {
  const started = [];
  const queue = createCallQueue({
    maxConcurrent: 1,
    onStart: async (job) => {
      started.push(job.id);
    },
    logger: quiet,
  });

  const first = queue.submit({ id: 'a' });
  const second = queue.submit({ id: 'b' });
  assert.equal(first.queued, false);
  assert.equal(second.queued, true);
  assert.equal(second.position, 1);
  assert.deepEqual(queue.stats(), { active: 1, waiting: 1, max: 1 });

  queue.release('a');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(started, ['a', 'b']);
});

test('a failed start frees the slot and moves on', async () => {
  const started = [];
  let calls = 0;
  const queue = createCallQueue({
    maxConcurrent: 1,
    onStart: async (job) => {
      calls += 1;
      if (calls === 1) throw new Error('dial failed');
      started.push(job.id);
    },
    logger: quiet,
  });

  queue.submit({ id: 'a' });
  queue.submit({ id: 'b' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(started, ['b']);
});
