/**
 * The contract between what an agent asked for and what comes back.
 *
 * A result can look perfectly plausible and still not answer the request: a
 * table for four when two were asked for, a booking on the wrong night, a
 * "confirmed" with nothing behind it. The extractor is a language model, so it
 * will occasionally produce exactly that. This module checks the result against
 * the request it belongs to, and an error here clears `success`, so an agent
 * never acts on a result that does not match what it asked for.
 */

/** What each objective may ask for, and what it must get back. */
export const OBJECTIVE_CONTRACTS = {
  book_table: {
    requires: ['to', 'objective', 'details.party_size', 'details.date', 'details.time', 'details.name'],
    optional: ['language', 'business.name', 'details.notes', 'constraints', 'callback_url', 'metadata'],
    result_requires: ['outcome', 'success', 'confirmation.party_size', 'confirmation.date', 'confirmation.time', 'confirmation.name'],
  },
  ask_question: {
    requires: ['to', 'objective', 'details.question'],
    optional: ['language', 'business.name', 'callback_url', 'metadata'],
    result_requires: ['outcome', 'success'],
  },
};

export function contractFor(objective) {
  return OBJECTIVE_CONTRACTS[objective] ?? null;
}

/**
 * Compare a finished result with the request that started it.
 * Returns { ok, violations: [{ code, field, severity, message }] }.
 */
export function validateResultAgainstRequest(result, request) {
  const violations = [];
  if (!request) return { ok: true, violations };

  const push = (code, field, severity, message) => violations.push({ code, field, severity, message });

  if (result.objective && request.objective && result.objective !== request.objective) {
    push('objective_mismatch', 'objective', 'error', `Result is for ${result.objective}, the request was ${request.objective}.`);
  }

  if ((result.language ?? 'en') !== (request.language ?? 'en')) {
    push('language_mismatch', 'language', 'warning', `Result is in ${result.language}, the request asked for ${request.language}.`);
  }

  const confirmation = result.confirmation ?? {};
  const details = request.details ?? {};
  const constraints = request.constraints ?? {};

  if (result.outcome === 'confirmed') {
    if (request.objective === 'book_table') {
      if (details.party_size != null && confirmation.party_size != null && confirmation.party_size !== details.party_size) {
        push(
          'party_size_mismatch',
          'confirmation.party_size',
          'error',
          `Booked for ${confirmation.party_size}, asked for ${details.party_size}.`,
        );
      }

      if (details.time && confirmation.time && confirmation.time !== details.time) {
        if (constraints.accept_alternative_time) {
          push('time_changed', 'confirmation.time', 'warning', `Booked at ${confirmation.time} instead of ${details.time}; alternatives were allowed.`);
        } else {
          push('time_mismatch', 'confirmation.time', 'error', `Booked at ${confirmation.time}, asked for ${details.time}, and alternatives were refused.`);
        }
      }

      if (details.date && confirmation.date && confirmation.date !== details.date) {
        if (constraints.accept_alternative_date) {
          push('date_changed', 'confirmation.date', 'warning', `Booked on ${confirmation.date} instead of ${details.date}.`);
        } else {
          push('date_mismatch', 'confirmation.date', 'error', `Booked on ${confirmation.date}, asked for ${details.date}.`);
        }
      }

      if (!confirmation.reference && !confirmation.time) {
        push('unfounded_confirmation', 'confirmation', 'error', 'Confirmed with neither a reference nor a time.');
      }

      if (details.name && confirmation.name) {
        const same = normalizeName(confirmation.name) === normalizeName(details.name);
        if (!same) {
          push('name_mismatch', 'confirmation.name', 'warning', `Booked under ${confirmation.name}, asked for ${details.name}.`);
        }
      }
    }
  }

  if (result.outcome === 'alternative_offered' && (!result.alternatives || result.alternatives.length === 0)) {
    push('alternative_missing', 'alternatives', 'warning', 'Outcome says an alternative was offered, but none is recorded.');
  }

  if (result.outcome === 'declined' && result.alternatives?.length) {
    push('declined_with_alternatives', 'alternatives', 'warning', 'Declined, but alternatives were recorded.');
  }

  return { ok: violations.every((v) => v.severity !== 'error'), violations };
}

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u064B-\u0652]/g, '') // Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ىي]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}
