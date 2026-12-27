/**
 * Two rules that keep a phone agent honest:
 *
 *   1. Never state a price, a time or availability nobody told it.
 *   2. Read the arrangement back before agreeing to it.
 *
 * Neither is a prompt instruction. Prompts drift, especially under a fast model
 * on a bad line, so both are checked in code on what was actually said.
 */

const MONEY =
  /(?:\$\s?\d+(?:[.,]\d{1,2})?)|(?:\b\d+(?:[.,]\d{1,2})?\s?(?:dollars?|euros?|pounds?|dirhams?|dh|mad)\b)/gi;
const CLOCK = /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s?(?:am|pm)\b/gi;
const AVAILABILITY =
  /\b(?:we(?:'re| are)? fully booked|sold out|no (?:tables?|slots?|space|availability)|we have (?:a |one )?(?:table|slot|space|opening)|we can (?:do|fit|seat|accommodate|take you))\b/gi;

// What the other side said that could support an availability claim.
const SUPPORT =
  /\b(?:yes|yeah|yep|sure|available|we have|we can|that works|works for us|can do|booked|no|not|sorry|full|free)\b/i;

const UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};

/** "eight" -> "8", "twenty five" -> "25", so a spoken number matches a written one. */
export function digitsIn(text) {
  const found = new Set(String(text ?? '').match(/\d+/g) ?? []);
  const words = String(text ?? '')
    .toLowerCase()
    .replace(/[-,]/g, ' ')
    .split(/\s+/);
  for (let i = 0; i < words.length; i += 1) {
    const first = UNITS[words[i]];
    if (first === undefined) continue;
    const second = UNITS[words[i + 1]];
    const value = second !== undefined && first >= 20 && second < 10 ? first + second : first;
    found.add(String(value));
  }
  return found;
}

/** Every price, clock time and availability statement in one spoken line. */
export function findClaims(text) {
  const source = String(text ?? '');
  const claims = [];
  for (const match of source.match(MONEY) ?? []) claims.push({ kind: 'price', text: match.trim() });
  for (const match of source.match(CLOCK) ?? []) claims.push({ kind: 'time', text: match.trim() });
  for (const match of source.match(AVAILABILITY) ?? []) claims.push({ kind: 'availability', text: match.trim() });
  return claims;
}

/**
 * Claims the agent made that nothing in `known` supports. `known` is what the
 * other side said plus what the request already contained: the only places a
 * price, a time or availability could legitimately come from.
 *
 * It catches numbers and availability statements, not paraphrase. A model that
 * invents "we are quite busy this week" in its own words gets past it; the
 * extraction check and the read-back are the other two nets.
 */
export function unsupportedClaims(reply, { known = [] } = {}) {
  const knownText = (Array.isArray(known) ? known : [known]).filter(Boolean).join(' \n ');
  const knownDigits = digitsIn(knownText);
  const unsupported = [];
  for (const claim of findClaims(reply)) {
    if (claim.kind === 'availability') {
      if (!SUPPORT.test(knownText)) unsupported.push(claim);
      continue;
    }
    const claimDigits = digitsIn(claim.text);
    const supported = [...claimDigits].some((digit) => knownDigits.has(digit));
    if (!supported) unsupported.push(claim);
  }
  return unsupported;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** 2027-01-02 -> "January 2nd"; anything else is left as it was. */
export function speakDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!match) return value;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return value;
  const day = Number(match[3]);
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  return `${month} ${day}${suffix}`;
}

/** 20:00 -> "8 pm"; 20:30 -> "8:30 pm". */
export function speakTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''));
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? 'pm' : 'am';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return minute === '00' ? `${twelve} ${suffix}` : `${twelve}:${minute} ${suffix}`;
}

const READ_BACK_ORDER = [
  ['date', speakDate],
  ['time', speakTime],
  ['party_size', (value) => String(value)],
  ['name', (value) => String(value)],
];

/** "Let me read that back: January 2nd, 8 pm, 2, Zouhir. Have I got that right?" */
export function readBackLine(fields = {}) {
  const parts = READ_BACK_ORDER.map(([key, speak]) =>
    fields[key] === undefined || fields[key] === null || fields[key] === '' ? null : speak(fields[key]),
  ).filter(Boolean);
  if (parts.length === 0) return null;
  return `Let me read that back: ${parts.join(', ')}. Have I got that right?`;
}
