import fs from 'node:fs';

/**
 * What is kept, and for how long.
 *
 * This service records strangers' conversations. Keeping every one of them
 * forever is not something the person whose number is being dialled agreed to,
 * so a call can be deleted on request and old ones are purged.
 *
 * Twilio's own audio recording is off in this build (`Record: "false"`), so what
 * is purged here is the transcript, the structured result and any local
 * recording file this process wrote.
 */

/** Remove calls older than the window, with their local recording files. */
export function purgeExpired({ store, olderThanDays = 30, now = new Date(), logger = console } = {}) {
  if (!olderThanDays || olderThanDays <= 0) return { purged: [], kept: store.list(1000).length, disabled: true };
  const cutoff = now.getTime() - olderThanDays * 24 * 60 * 60 * 1000;
  const purged = [];
  for (const job of store.list(1000)) {
    const created = Date.parse(job.created_at ?? '');
    if (!Number.isFinite(created) || created >= cutoff) continue;
    removeRecording(job, logger);
    store.delete(job.id);
    purged.push(job.id);
  }
  if (purged.length) logger.warn(`[retention] purged ${purged.length} call(s) older than ${olderThanDays} days`);
  return { purged, kept: store.list(1000).length };
}

/** Delete one call, its transcript and its local recording. */
export function deleteCall({ store, id, logger = console }) {
  const job = store.get(id);
  if (!job) return null;
  removeRecording(job, logger);
  store.delete(id);
  return { call_id: id, deleted: true };
}

function removeRecording(job, logger) {
  const path = job.recording_path ?? job.result?.recording_path;
  if (!path) return;
  try {
    fs.rmSync(path, { force: true });
  } catch (err) {
    logger.warn(`[retention] could not remove ${path}: ${err.message}`);
  }
}
