import { findPrice } from './approval.js';

/**
 * Three calls, one answer.
 *
 * "Find me a plumber who can come today" is really "who is cheapest, or who can
 * come soonest". Three separate results make the caller do the comparison; this
 * does it once, by the rule the caller named, and says which one won and why.
 */

export const COMPARE_BY = ['time', 'price'];

/** Turn one finished call into a comparable row. */
export function comparisonRow(job, result) {
  const confirmation = result?.confirmation ?? {};
  const personTurns = (result?.transcript ?? []).filter((turn) => turn.role === 'person');
  const price = findPrice(`${confirmation.notes ?? ''} ${result?.summary ?? ''}`) ??
    personTurns.map((turn) => findPrice(turn.text)).find(Boolean) ??
    null;
  return {
    call_id: job.id,
    to: job.request?.to ?? null,
    label: job.label ?? null,
    outcome: result?.outcome ?? job.status ?? null,
    success: result?.success ?? null,
    time: confirmation.time ?? null,
    date: confirmation.date ?? null,
    reference: confirmation.reference ?? null,
    notes: confirmation.notes ?? null,
    price: price ? { amount: price.amount, currency: price.currency } : null,
    seconds: result?.duration_seconds ?? null,
    cost_usd: result?.cost?.total_usd ?? null,
  };
}

const minutesOf = (time) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * Rank the rows by the caller's rule. A row that succeeded with a value always
 * beats one that did not; the rest keep their order, so the table is stable and
 * a caller can read it top to bottom.
 */
export function compare(rows, { by = 'time' } = {}) {
  const scored = rows.map((row, index) => {
    const value = by === 'price' ? row.price?.amount ?? null : minutesOf(row.time);
    return { row, index, value: row.success && value != null ? value : null };
  });
  const usable = scored.filter((entry) => entry.value != null).sort((a, b) => a.value - b.value || a.index - b.index);
  const rest = scored.filter((entry) => entry.value == null);
  const ranked = [...usable, ...rest];
  const winner = usable[0]?.row ?? null;
  return {
    by,
    ranked: ranked.map((entry, position) => ({ position: position + 1, ...entry.row })),
    best: winner,
    best_reason: winner
      ? by === 'price'
        ? `${winner.label ?? winner.to} quoted the lowest price (${winner.price.amount} ${winner.price.currency ?? ''}`.trim() + ')'
        : `${winner.label ?? winner.to} offered the earliest time (${winner.time})`
      : `no call came back with a ${by === 'price' ? 'price' : 'time'}`,
  };
}
