import crypto from 'node:crypto';

/**
 * One objective, several numbers.
 *
 * "Find me a plumber who can come today" is really "call five plumbers until
 * one says yes". A chain places the calls in the order given and stops at the
 * first complete result, so the caller sends intent instead of doing the
 * dialling. Nothing here spends money by itself: each call is a normal call
 * with its own request, and the chain only decides which one to start next.
 */

export const CHAIN_MAX_TARGETS = 10;

const E164 = /^\+[1-9]\d{6,14}$/;

/** Accept ["+1...", {to, label}] and return {ok, errors, targets}. */
export function normalizeTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    return { ok: false, errors: ['`targets` must be a non-empty array of E.164 numbers or {to, label} objects.'] };
  }
  if (targets.length > CHAIN_MAX_TARGETS) {
    return { ok: false, errors: [`\`targets\` holds at most ${CHAIN_MAX_TARGETS} numbers; split larger jobs into several chains.`] };
  }
  const errors = [];
  const list = targets.map((target, index) => {
    const raw = typeof target === 'string' ? { to: target } : target ?? {};
    const to = String(raw.to ?? '').replace(/[\s()\-.]/g, '');
    if (!E164.test(to)) errors.push(`targets[${index}].to must be an E.164 phone number, for example +14155550123.`);
    return { to, label: raw.label == null ? null : String(raw.label) };
  });
  return errors.length ? { ok: false, errors } : { ok: true, targets: list };
}

/**
 * A result is complete when the call succeeded and every field the caller said
 * it needs is actually there. Anything else and the next target is worth a try.
 */
export function isComplete(result, { mustHave = [] } = {}) {
  if (!result || result.success !== true) return false;
  const fields = { ...(result.confirmation ?? {}), ...(result.fields ?? {}) };
  return mustHave.every((key) => {
    const value = fields[key];
    if (value === undefined || value === null) return false;
    return typeof value === 'string' ? value.trim() !== '' : true;
  });
}

export function createChain({ request, targets, mustHave = [], dryRun = false }) {
  const now = new Date().toISOString();
  return {
    id: `chain_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    status: 'running',
    created_at: now,
    updated_at: now,
    request,
    targets,
    must_have: mustHave,
    dry_run: dryRun,
    current: 0,
    rows: [],
    winner_call_id: null,
    note: dryRun
      ? 'Dry run: no call was placed. Each call waits for POST /voice/outbound?call_id=<id> and a relay.'
      : null,
  };
}

/** The table row for one finished call. */
export function rowForJob(job, result) {
  return {
    index: job.chain_index ?? null,
    to: job.request?.to ?? null,
    label: job.label ?? null,
    call_id: job.id,
    status: job.status ?? null,
    outcome: result?.outcome ?? null,
    success: result?.success ?? null,
    fields: result?.confirmation ?? null,
    summary: result?.summary ?? null,
    minutes: result?.cost?.minutes ?? null,
    cost_usd: result?.cost?.total_usd ?? null,
    recording_url: result?.recording_url ?? job.recording_url ?? null,
    error: job.error ?? result?.error ?? null,
  };
}

/** Where the chain goes after one call finishes. */
export function nextStep(chain, { result }) {
  if (isComplete(result, { mustHave: chain.must_have })) return { action: 'stop', reason: 'complete' };
  if (chain.current + 1 >= chain.targets.length) return { action: 'stop', reason: 'targets_exhausted' };
  return { action: 'continue', index: chain.current + 1 };
}
