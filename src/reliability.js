/**
 * Which numbers actually answer.
 *
 * After a few dozen calls the store already knows something no directory does:
 * this garage picks up, that clinic never does, this one answers and then
 * refuses. A chain can use that instead of dialling in the order someone typed.
 *
 * It is a score from what happened, not a rating of the business: answer rate
 * first, then how often a call produced a usable result.
 */

const NOT_ANSWERED = new Set(['no_answer', 'voicemail', 'failed', 'wrong_number']);

/** Per-number statistics from the calls in the store. */
export function reliabilityFor(jobs = []) {
  const byNumber = new Map();
  for (const job of jobs) {
    const to = job.request?.to;
    if (!to) continue;
    const entry = byNumber.get(to) ?? {
      to,
      labels: new Set(),
      calls: 0,
      answered: 0,
      succeeded: 0,
      last_called_at: null,
    };
    entry.calls += 1;
    if (job.label) entry.labels.add(job.label);
    const result = job.result ?? null;
    if (result) {
      if (!NOT_ANSWERED.has(result.outcome)) entry.answered += 1;
      if (result.success === true) entry.succeeded += 1;
    }
    const at = job.updated_at ?? job.created_at ?? null;
    if (at && (!entry.last_called_at || at > entry.last_called_at)) entry.last_called_at = at;
    byNumber.set(to, entry);
  }

  return [...byNumber.values()]
    .map((entry) => ({
      to: entry.to,
      label: [...entry.labels][0] ?? null,
      calls: entry.calls,
      answered: entry.answered,
      succeeded: entry.succeeded,
      answer_rate: entry.calls ? Math.round((entry.answered / entry.calls) * 100) / 100 : 0,
      success_rate: entry.calls ? Math.round((entry.succeeded / entry.calls) * 100) / 100 : 0,
      last_called_at: entry.last_called_at,
    }))
    .sort((a, b) => b.answer_rate - a.answer_rate || b.calls - a.calls || a.to.localeCompare(b.to));
}

/**
 * Order targets so the numbers that answered before are dialled first, and the
 * ones that never did are dialled last. A number with no history sits between
 * the two and keeps its place: no evidence is not bad evidence, and it is not
 * good evidence either.
 */
export function orderByReliability(targets = [], stats = []) {
  const rates = new Map(stats.map((entry) => [entry.to, entry.answer_rate]));
  return [...targets]
    .map((target, index) => ({ target, index, rate: rates.has(target.to) ? rates.get(target.to) : 0.5 }))
    .sort((a, b) => b.rate - a.rate || a.index - b.index)
    .map((entry) => entry.target);
}
