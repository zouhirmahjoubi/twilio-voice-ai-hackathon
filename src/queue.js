/**
 * A cap on simultaneous calls, with a queue behind it.
 *
 * Twilio answers a burst with error 64109 and drops the call. A queue turns
 * that into a wait, and gives the caller an honest `queued` state instead of a
 * failure it has to guess about.
 */
export function createCallQueue({ maxConcurrent = 4, onStart = async () => {}, logger = console } = {}) {
  const active = new Set();
  const waiting = [];

  async function drain() {
    while (active.size < maxConcurrent && waiting.length > 0) {
      const next = waiting.shift();
      active.add(next.id);
      next.started();
      try {
        await onStart(next.job);
      } catch (err) {
        logger.error(`[queue] could not start ${next.id}: ${err.message}`);
        next.failed(err);
      } finally {
        active.delete(next.id);
      }
    }
  }

  return {
    reserve(id) {
      if (active.size >= maxConcurrent) return false;
      active.add(id);
      return true;
    },

    /** @returns {{ queued: boolean, position?: number }} */
    submit(job, { started = () => {}, failed = () => {} } = {}) {
      if (active.size < maxConcurrent) {
        active.add(job.id);
        onStart(job).catch((err) => {
          logger.error(`[queue] could not start ${job.id}: ${err.message}`);
          failed(err);
        }).finally(() => {
          active.delete(job.id);
          drain();
        });
        return { queued: false };
      }
      waiting.push({ id: job.id, job, started, failed });
      return { queued: true, position: waiting.length };
    },

    /** Take a slot for a call that is about to dial. False when there is no room. */
    reserve(id) {
      if (active.size >= maxConcurrent) return false;
      active.add(id);
      return true;
    },

    /** Called when a call ends, however it ended. */
    release(id) {
      active.delete(id);
      drain();
    },

    stats() {
      return { active: active.size, waiting: waiting.length, max: maxConcurrent };
    },
  };
}
