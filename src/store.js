import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Call jobs. In memory, mirrored to one JSON file so a restart does not lose
 * the results an agent is still polling for. Deliberately not a database.
 */
export function createStore({ dataDir, limit = 300 } = {}) {
  const file = dataDir ? path.join(dataDir, 'calls.json') : null;
  const jobs = new Map();

  if (file && fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const job of saved.jobs ?? []) {
        // A call that was in flight when the process stopped is not in flight
        // now. Saying so is better than a live page that shows it forever.
        if (['queued', 'dialing', 'in_progress'].includes(job.status)) {
          job.status = 'interrupted';
          job.updated_at = new Date().toISOString();
        }
        jobs.set(job.id, job);
      }
    } catch (err) {
      console.warn('[store] could not read saved calls:', err.message);
    }
  }

  let writeTimer = null;
  function persist() {
    if (!file) return;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const list = [...jobs.values()].slice(-limit);
        fs.writeFileSync(file, JSON.stringify({ saved_at: new Date().toISOString(), jobs: list }, null, 2));
      } catch (err) {
        console.warn('[store] could not save calls:', err.message);
      }
    }, 250);
    writeTimer.unref?.();
  }

  return {
    create(data) {
      const id = `call_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const now = new Date().toISOString();
      const job = {
        id,
        status: 'queued',
        created_at: now,
        updated_at: now,
        request: data.request,
        direction: data.direction ?? 'outbound',
        transcript: [],
        result: null,
        error: null,
        twilio: {},
        ...data,
        id,
        created_at: now,
      };
      jobs.set(id, job);
      if (jobs.size > limit) {
        const oldest = [...jobs.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
        if (oldest) jobs.delete(oldest.id);
      }
      persist();
      return job;
    },

    get(id) {
      return jobs.get(id) ?? null;
    },

    update(id, patch) {
      const job = jobs.get(id);
      if (!job) return null;
      Object.assign(job, patch, { updated_at: new Date().toISOString() });
      persist();
      return job;
    },

    appendTranscript(id, entry) {
      const job = jobs.get(id);
      if (!job) return null;
      job.transcript.push(entry);
      job.updated_at = new Date().toISOString();
      persist();
      return job;
    },

    delete(id) {
      const existed = jobs.delete(id);
      if (existed) persist();
      return existed;
    },

    list(limit = 50) {
      return [...jobs.values()]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit);
    },
  };
}
