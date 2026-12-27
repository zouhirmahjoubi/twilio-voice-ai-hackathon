/**
 * Do not call a business at two in the morning.
 *
 * The target's local time comes from a timezone the request supplies, or from
 * DEFAULT_CALL_TIMEZONE. There is no area-code to timezone lookup here: that
 * table is country-specific, easy to get wrong, and wrong means calling a
 * stranger at night. If no timezone is known, the guard uses UTC and says so.
 */
export function localTimeIn(timeZone, now = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return { minutes, weekday: parts.weekday, hhmm: `${parts.hour}:${parts.minute}`, timeZone };
}

/**
 * @returns {{ allowed: boolean, reason?: string, local: object, next_opening?: string }}
 */
export function checkCallWindow({ timeZone, earliest = '08:00', latest = '21:00', now = new Date() }) {
  const zone = timeZone || 'UTC';
  let local;
  try {
    local = localTimeIn(zone, now);
  } catch {
    return { allowed: false, reason: `Unknown timezone "${zone}".`, local: { timeZone: zone } };
  }
  const start = toMinutes(earliest);
  const end = toMinutes(latest);
  const allowed = local.minutes >= start && local.minutes <= end;
  return {
    allowed,
    reason: allowed
      ? undefined
      : `It is ${local.hhmm} on ${local.weekday} for the business (${zone}); calls are allowed between ${earliest} and ${latest}.`,
    local,
    next_opening: allowed ? undefined : `${earliest} ${zone}`,
  };
}

function toMinutes(hhmm) {
  const [hours, minutes] = String(hhmm).split(':').map(Number);
  return hours * 60 + (minutes || 0);
}
