/**
 * The three things that stop a bill, a double call, or a runaway loop.
 *
 *   kill switch   - one flag, and no new call is placed
 *   spend cap     - a daily estimate the service refuses to go past
 *   idempotency   - the same request twice makes one call, not two
 *
 * They are checked in that order, before anything is dialled, and each one says
 * plainly why it refused. An agent retrying on a timeout is normal; a business
 * rung twice in four minutes is the most visible bug this product can have.
 */

/** Spend and duplicate bookkeeping for the calls in the store. */
export function usageToday(jobs, { now = new Date() } = {}) {
  const day = now.toISOString().slice(0, 10);
  let calls = 0;
  let seconds = 0;
  let usd = 0;
  for (const job of jobs) {
    const started = job.created_at ?? job.started_at;
    if (!started || String(started).slice(0, 10) !== day) continue;
    calls += 1;
    const result = job.result ?? null;
    seconds += Number(result?.duration_seconds ?? 0);
    usd += Number(result?.cost?.total_usd ?? 0);
  }
  return {
    day,
    calls,
    minutes: Math.round((seconds / 60) * 100) / 100,
    estimated_usd: Math.round(usd * 10000) / 10000,
  };
}

/** Refuse a call that would go past today's cap. */
export function spendCheck(usage, capUsd) {
  if (!capUsd || capUsd <= 0) return { allowed: true };
  if (usage.estimated_usd < capUsd) {
    return { allowed: true, remaining_usd: Math.round((capUsd - usage.estimated_usd) * 10000) / 10000 };
  }
  return {
    allowed: false,
    reason: `Today's estimated spend is $${usage.estimated_usd}, at the $${capUsd} cap. Raise DAILY_SPEND_CAP_USD or wait until tomorrow.`,
    cap_usd: capUsd,
    usage,
  };
}

/** Was this exact objective aimed at this number a moment ago? */
export function findDuplicate(jobs, { to, objective, windowMinutes = 10, now = new Date() }) {
  if (!windowMinutes || windowMinutes <= 0) return null;
  const since = now.getTime() - windowMinutes * 60 * 1000;
  for (const job of jobs) {
    if (job.request?.to !== to) continue;
    if (job.request?.objective !== objective) continue;
    const started = Date.parse(job.created_at ?? '');
    if (!Number.isFinite(started) || started < since) continue;
    return {
      call_id: job.id,
      status: job.status,
      created_at: job.created_at,
      minutes_ago: Math.round(((now.getTime() - started) / 60000) * 10) / 10,
    };
  }
  return null;
}
