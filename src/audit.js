/**
 * The audit pass.
 *
 * A model that invents a confirmation reference is the one failure that makes
 * the whole product untrustworthy, so every field is checked against what was
 * actually said before the result leaves the building. A field nothing supports
 * is removed, not softened, and the result says which ones went.
 *
 * Two kinds of support count:
 *   - the person said it, and the transcript has the line (evidence.speaker)
 *   - the request already contained it, so the agent is restating what was asked
 */

export const AUDITED_FIELDS = ['reference', 'date', 'time', 'party_size', 'name'];

export function auditResult(result, { request = null, transcript = [] } = {}) {
  const confirmation = { ...(result.confirmation ?? {}) };
  const heard = (transcript ?? []).filter((turn) => turn.role === 'person' && !turn.dtmf);

  // With nothing said on the call there is nothing to check against. Say that
  // instead of claiming the fields are supported or blanking them on a guess.
  if (heard.length === 0) {
    result.audit = { checked: 0, blanked: [], hallucination_rate: 0, skipped: 'no transcript to check against' };
    return result;
  }

  const evidence = result.evidence ?? {};
  const blanked = [];
  let checked = 0;

  // An offered time is the model's reading of what the person said ("we can do
  // nine fifteen"): the quote check cannot match a spoken time to 21:15, so an
  // alternative is not blanked on a check that cannot see it.
  const unverifiable = result.outcome === 'alternative_offered' ? ['date', 'time'] : [];

  for (const field of AUDITED_FIELDS) {
    const value = confirmation[field];
    if (value == null || value === '') continue;
    if (unverifiable.includes(field)) continue;
    checked += 1;

    const fromPerson = evidence[field]?.speaker === 'person';
    const fromRequest =
      request?.details?.[field] != null && String(request.details[field]) === String(value);
    if (fromPerson || fromRequest) continue;

    blanked.push({ field, value, reason: 'nothing in the transcript supports this' });
    confirmation[field] = null;
  }

  result.confirmation = confirmation;
  result.audit = {
    checked,
    blanked,
    hallucination_rate: checked === 0 ? 0 : Math.round((blanked.length / checked) * 1000) / 1000,
  };
  if (unverifiable.length) result.audit.not_checked = unverifiable;

  // A confirmed booking with its time or date removed is not confirmed. Saying
  // so is better than returning success over an empty slot.
  if (result.success && blanked.length) {
    const objective = result.objective ?? request?.objective ?? null;
    const needed = objective === 'book_table' ? ['date', 'time'] : [];
    const lost = needed.filter((field) => blanked.some((entry) => entry.field === field));
    if (lost.length) {
      result.success = false;
      result.audit.downgraded = `a confirmed ${objective} lost its ${lost.join(' and ')}`;
    }
  }

  return result;
}
