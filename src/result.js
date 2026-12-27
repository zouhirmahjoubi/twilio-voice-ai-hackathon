import { estimateCallCost } from './pricing.js';
import { LANGUAGE_CODES, languageProfile, resolveLanguage, AUTO_LANGUAGE } from './languages.js';
import { validateResultAgainstRequest } from './contract.js';
import { TONES, toneProfile } from './tone.js';
import { parsePronunciation } from './pronounce.js';
import { negotiationPlan } from './negotiation.js';
import { auditResult } from './audit.js';

export const OBJECTIVES = ['book_table', 'ask_question'];
export const OUTCOMES = [
  'confirmed',
  'alternative_offered',
  'declined',
  'no_answer',
  'voicemail',
  'wrong_number',
  'failed',
  'incomplete',
  'partial',
  // The wider taxonomy: "failed" tells an agent nothing it can act on.
  'reached_human',
  'ivr_dead_end',
  'hung_up',
  // The person named a price above what the caller allowed, so nothing was
  // agreed and the caller has to decide.
  'needs_approval',
];

const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Validate the structured request an agent posts. Returns { ok, errors, request }.
 * Everything here is a load-bearing input: a wrong number dials a stranger.
 */
export function parseCallRequest(body = {}) {
  const errors = [];
  const to = String(body.to ?? '').replace(/[\s()\-.]/g, '');
  if (!to) errors.push('`to` is required: the phone number to call, in E.164 format.');
  else if (!E164.test(to)) errors.push('`to` must be an E.164 phone number, for example +14155550123.');

  const objective = String(body.objective ?? '').trim();
  if (!objective) errors.push('`objective` is required. Supported: ' + OBJECTIVES.join(', ') + '.');
  else if (!OBJECTIVES.includes(objective)) {
    errors.push(`Unsupported objective "${objective}". Supported: ${OBJECTIVES.join(', ')}.`);
  }

  const details = body.details ?? {};
  if (objective === 'book_table') {
    if (!Number.isInteger(details.party_size) || details.party_size < 1) {
      errors.push('`details.party_size` must be a positive integer for a booking.');
    }
    if (!details.date) errors.push('`details.date` is required (YYYY-MM-DD).');
    else if (/^\d{4}-\d{2}-\d{2}$/.test(details.date)) {
      const today = new Date().toISOString().slice(0, 10);
      if (details.date < today) {
        errors.push(`\`details.date\` is in the past (${details.date}); today is ${today}.`);
      }
    }
    if (!details.time) errors.push('`details.time` is required (24h HH:MM).');
    if (!details.name) errors.push('`details.name` is required: the name to book under.');
  }
  if (objective === 'ask_question' && !String(details.question ?? '').trim()) {
    errors.push('`details.question` is required when the objective is ask_question.');
  }

  const languageCode = String(body.language ?? 'en').trim().toLowerCase();
  if (body.language != null && languageCode !== AUTO_LANGUAGE && !resolveLanguage(languageCode)) {
    errors.push(`Unsupported language "${body.language}". Supported: ${LANGUAGE_CODES.join(', ')}.`);
  }

  const tone = String(body.tone ?? 'warm').trim().toLowerCase();
  if (body.tone != null && !TONES.includes(tone)) {
    errors.push(`Unsupported tone "${body.tone}". Supported: ${TONES.join(', ')}.`);
  }
  const maxPrice = body.constraints?.max_price ?? null;
  if (maxPrice != null) {
    const amount = Number(maxPrice.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      errors.push('`constraints.max_price.amount` must be a positive number.');
    } else if (maxPrice.currency != null && !/^[A-Za-z]{3}$/.test(String(maxPrice.currency))) {
      errors.push('`constraints.max_price.currency` must be a three-letter code, for example USD or EUR.');
    }
  }

  const resultLanguage = body.result_language == null ? null : String(body.result_language).trim().toLowerCase().slice(0, 2);
  if (resultLanguage != null && !['en', 'fr', 'ar'].includes(resultLanguage)) {
    errors.push('`result_language` must be en, fr or ar.');
  }

  const mustAsk = body.must_ask == null ? [] : body.must_ask;
  if (!Array.isArray(mustAsk) || mustAsk.length > 8 || mustAsk.some((q) => typeof q !== 'string' || !q.trim())) {
    errors.push('`must_ask` must be an array of up to eight non-empty questions.');
  }
  const pronunciation = parsePronunciation(body.pronounce);
  if (!pronunciation.ok) errors.push(...pronunciation.errors);

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    request: {
      to,
      objective,
      business: {
        name: String(body.business?.name ?? '').trim() || null,
        timezone: body.business?.timezone ? String(body.business.timezone).trim() : null,
      },
      details: {
        party_size: details.party_size ?? null,
        date: details.date ?? null,
        time: details.time ?? null,
        name: details.name ?? null,
        question: details.question ? String(details.question).trim() : null,
        notes: details.notes ? String(details.notes).trim() : null,
      },
      constraints: {
        latest_time: body.constraints?.latest_time ?? null,
        earliest_time: body.constraints?.earliest_time ?? null,
        accept_alternative_time: body.constraints?.accept_alternative_time !== false,
        accept_alternative_date: body.constraints?.accept_alternative_date === true,
        max_price: maxPrice
          ? { amount: Number(maxPrice.amount), currency: maxPrice.currency ? String(maxPrice.currency).toUpperCase() : null }
          : null,
      },
      language: languageCode === AUTO_LANGUAGE ? AUTO_LANGUAGE : resolveLanguage(languageCode)?.code ?? 'en',
      tone: toneProfile(tone).name,
      pronounce: pronunciation.map,
      must_ask: Array.isArray(mustAsk) ? mustAsk.map((q) => String(q).trim()) : [],
      negotiation: negotiationPlan({ negotiation: body.negotiation ?? null, askFor: details.ask_for ?? null }),
      result_language: resultLanguage,
      profile: body.profile ? String(body.profile).trim().toLowerCase() : null,
      stop_when: body.stop_when ? String(body.stop_when).slice(0, 200) : null,
      recording_notice: body.recording_notice == null ? null : body.recording_notice === true || body.recording_notice === 'always',
      budget: parseBudget(body.budget),
      callback_url: typeof body.callback_url === 'string' ? body.callback_url : null,
      callback_secret: typeof body.callback_secret === 'string' ? body.callback_secret : null,
      requester: body.requester?.url ? { url: String(body.requester.url) } : null,
      metadata: body.metadata ?? null,
    },
  };
}

/**
 * Turn whatever the model produced into the result an agent can rely on.
 * `success` is never taken from the model: it is derived from the outcome, so a
 * model that says "success: true" about a refusal cannot fake it.
 */
export function normalizeResult(raw = {}, context = {}) {
  const outcome = OUTCOMES.includes(raw.outcome) ? raw.outcome : 'incomplete';
  const confirmation = {
    reference: normalizeReference(raw.reference ?? raw.confirmation?.reference),
    date: normalizeDate(raw.date ?? raw.confirmation?.date),
    time: normalizeTime(raw.time ?? raw.confirmation?.time),
    party_size: toInt(raw.party_size ?? raw.confirmation?.party_size),
    name: clean(raw.name ?? raw.confirmation?.name),
    notes: clean(raw.notes ?? raw.confirmation?.notes),
  };
  const alternatives = Array.isArray(raw.alternatives)
    ? raw.alternatives
        .map((alt) => ({ date: clean(alt.date), time: clean(alt.time), note: clean(alt.note) }))
        .filter((alt) => alt.date || alt.time)
    : [];

  const seconds = context.seconds ?? 0;
  const base = {
    call_id: context.callId ?? null,
    status: context.status ?? 'completed',
    objective: context.objective ?? null,
    language: context.language ?? 'en',
    outcome,
    success: outcome === 'confirmed',
    budget_hit: context.budgetHit ?? null,
    confirmation,
    alternatives,
    contradictions: Array.isArray(raw.contradictions) ? raw.contradictions : [],
    retry: raw.retry ?? null,
    approval_required: raw.approval_required ?? null,
    summary: summaryFor(clean(raw.summary), outcome, confirmation, context),
    confidence: typeof raw.confidence === 'number' ? Math.min(1, Math.max(0, raw.confidence)) : null,
    transcript: context.transcript ?? [],
    started_at: context.startedAt ?? null,
    ended_at: context.endedAt ?? null,
    duration_seconds: seconds,
    cost: estimateCallCost({ seconds, direction: context.direction, usage: context.usage }),
    twilio: context.twilio ?? {},
    model: context.model ?? null,
    extraction: context.extractionSource ?? null,
    latency: context.latency ?? null,
    branch: context.branch ?? null,
    negotiation: context.negotiation ?? null,
    result_language: context.resultLanguage ?? context.request?.result_language ?? null,
  };
  // Claims the agent made that nothing in the call supported. Present only when
  // there were some, so a clean result stays clean.
  if (context.guardrails?.length) base.guardrails = context.guardrails;
  base.badge = badgeFor(base);

  // The result is checked against the request it belongs to. An error here
  // means it does not answer what was asked, so success cannot stand.
  const contract = validateResultAgainstRequest(base, context.request ?? null);
  base.contract = contract;
  if (!contract.ok) base.success = false;
  base.evidence = attachEvidence(base, context.transcript ?? [], context.request ?? null);
  // The audit runs last, on the finished result: anything the transcript does
  // not support is removed before an agent can act on it.
  auditResult(base, { request: context.request ?? null, transcript: context.transcript ?? [] });
  return base;
}

/**
 * Arabic results must read as Arabic. Models drift back to English for the
 * summary even when the whole call was in Arabic, so when the summary has no
 * Arabic letters the result is rebuilt from the fields that were confirmed.
 */
function summaryFor(summary, outcome, confirmation, context) {
  const language = context.language ?? 'en';
  if (language === 'ar' && summary && !/[\u0600-\u06FF]/.test(summary)) {
    return arabicSummary(outcome, confirmation);
  }
  return summary ?? defaultSummary(outcome, confirmation, context.objective);
}

function arabicSummary(outcome, confirmation) {
  const people = confirmation.party_size ? `${confirmation.party_size} ${confirmation.party_size === 1 ? 'شخص' : 'أشخاص'}` : '';
  const time = confirmation.time ? `على الساعة ${confirmation.time}` : '';
  const date = confirmation.date ? `يوم ${confirmation.date}` : '';
  const reference = confirmation.reference ? `، رقم التأكيد ${confirmation.reference}` : '';
  switch (outcome) {
    case 'confirmed':
      return `تم تأكيد الحجز${people ? ` لـ${people}` : ''}${date ? ` ${date}` : ''}${time ? ` ${time}` : ''}${confirmation.name ? ` باسم ${confirmation.name}` : ''}${reference}.`;
    case 'alternative_offered':
      return 'الوقت المطلوب غير متوفر، واقترحوا وقتاً آخر.';
    case 'declined':
      return 'رفضوا الطلب.';
    case 'no_answer':
      return 'لم يجب أحد على المكالمة.';
    case 'voicemail':
      return 'وصلت المكالمة إلى بريد صوتي، ولم تحدث محادثة.';
    case 'wrong_number':
      return 'الرقم لا يخص المؤسسة المطلوبة.';
    case 'failed':
      return 'لم تتم المكالمة.';
    default:
      return 'انتهت المكالمة دون تأكيد الحجز.';
  }
}

/**
 * Every extracted field points at the sentence it came from. An agent that gets
 * "4471" without the line that said it cannot tell a real answer from a
 * hallucination; one glance at the quote settles it.
 */
export function attachEvidence(result, transcript, request = null) {
  const evidence = {};
  const needsHumanCheck = [];
  for (const field of ['reference', 'date', 'time', 'party_size', 'name']) {
    const value = result.confirmation?.[field];
    if (value == null || value === '') continue;

    const found = findQuote(transcript, value);
    // A field the business said out loud is worth more than one only the agent
    // said. A field with no quote at all is worth least, unless the contract
    // already checked it against the request, which is what date and time get.
    const matchesRequest = request?.details?.[field] != null && String(request.details[field]) === String(value);
    const confidence = found.speaker === 'person' ? 0.9 : found.speaker === 'agent' ? 0.6 : matchesRequest ? 0.8 : 0.3;
    evidence[field] = { ...found, confidence, needs_human_check: confidence < 0.6 };
    if (confidence < 0.6) needsHumanCheck.push(field);
  }
  result.needs_human_check = needsHumanCheck;
  return evidence;
}

function findQuote(transcript, value) {
  const needle = comparable(value);
  if (!needle) return { value, quote: null, turn_index: null, speaker: null };
  for (let index = 0; index < transcript.length; index += 1) {
    const turn = transcript[index];
    if (turn.role !== 'person' || turn.dtmf) continue;
    if (comparable(turn.text).includes(needle)) {
      return { value, quote: turn.text, turn_index: index, speaker: 'person' };
    }
  }
  // A value the agent itself said back is still evidence, just weaker.
  for (let index = 0; index < transcript.length; index += 1) {
    const turn = transcript[index];
    if (turn.role === 'person' || turn.dtmf) continue;
    if (comparable(turn.text).includes(needle)) {
      return { value, quote: turn.text, turn_index: index, speaker: 'agent' };
    }
  }
  return { value, quote: null, turn_index: null, speaker: null };
}

/** Strip punctuation, case and Arabic diacritics; map Arabic-Indic digits to ASCII. */
/**
 * Times and dates in one shape, whatever the model heard: "8 pm", "20h00" and
 * "20:00" all become "20:00"; "02/01/2027" becomes "2027-01-02".
 */
export function normalizeTime(value) {
  if (value == null) return null;
  const text = String(value).trim().toLowerCase();
  const clock = /^(\d{1,2})[:h](\d{2})$/.exec(text);
  if (clock) return `${String(Number(clock[1])).padStart(2, '0')}:${clock[2]}`;
  const twelve = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(text);
  if (twelve) {
    const hour = Number(twelve[1]) % 12 + (twelve[3] === 'pm' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${twelve[2] ?? '00'}`;
  }
  const bare = /^(\d{1,2})$/.exec(text);
  if (bare) return `${String(Number(bare[1])).padStart(2, '0')}:00`;
  return String(value).trim();
}

export function normalizeDate(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (dmy) return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  return text;
}

const NUMBER_WORDS = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  zero_: '0', un: '1', une: '1', deux: '2', trois: '3', quatre: '4', cinq: '5', six_: '6', sept: '7', huit: '8', neuf: '9', dix: '10',
  'صفر': '0', 'واحد': '1', 'واحدة': '1', 'اثنين': '2', 'ثلاثة': '3', 'أربعة': '4', 'خمسة': '5', 'ستة': '6', 'سبعة': '7', 'ثمانية': '8', 'تسعة': '9',
};

/**
 * Comparable text: on a phone call every number arrives as words ("four four
 * seven one"), so the words become digits before comparing. Without this, a
 * reference the business clearly said looks like one nobody said.
 */
function comparable(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .split(/[^\p{L}\p{N}]+/u)
    // The hamza was normalised away above, so try the word as written too:
    // "أربعة" is a four, and so is "اربعة".
    .map((word) => NUMBER_WORDS[word] ?? NUMBER_WORDS[restoreHamza(word)] ?? word)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** The common Arabic words whose spelling the normaliser changed. */
const HAMZA_WORDS = {
  اربعة: 'أربعة',
  اربع: 'أربع',
  اثنين: 'اثنين',
  اثنان: 'اثنان',
  احد: 'أحد',
};

function restoreHamza(word) {
  return HAMZA_WORDS[word] ?? word;
}

function parseBudget(budget = {}) {
  const number = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);
  return {
    max_minutes: number(budget?.max_minutes),
    max_attempts: number(budget?.max_attempts),
    max_dtmf_presses: number(budget?.max_dtmf_presses),
  };
}

function defaultSummary(outcome, confirmation, objective) {
  const parts = [];
  if (confirmation.party_size) parts.push(`${confirmation.party_size} ${confirmation.party_size === 1 ? 'person' : 'people'}`);
  if (confirmation.time) parts.push(`at ${friendlyTime(confirmation.time)}`);
  if (confirmation.date) parts.push(`on ${friendlyDate(confirmation.date)}`);
  const detail = parts.join(' ');
  switch (outcome) {
    case 'confirmed':
      return `Confirmed${detail ? ` ${detail}` : ''}${confirmation.reference ? `, reference ${confirmation.reference}` : ''}.`;
    case 'alternative_offered':
      return 'The exact request was not available; the business offered another time.';
    case 'declined':
      return 'The business declined the request.';
    case 'no_answer':
      return 'Nobody answered the call.';
    case 'voicemail':
      return 'The call reached voicemail, so no conversation happened.';
    case 'wrong_number':
      return 'The number did not reach the expected business.';
    case 'failed':
      return 'The call did not connect.';
    case 'partial':
      return 'The call ended before the request was settled.';
    default:
      return objective === 'book_table'
        ? 'The call ended without a confirmed booking.'
        : 'The call ended without a clear answer.';
  }
}

/** "20:00" -> "8 pm", "19:30" -> "7:30 pm". Falls back to the raw value. */
function friendlyTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) return String(value ?? '');
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const suffix = hours >= 12 ? 'pm' : 'am';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return minutes === 0 ? `${twelve} ${suffix}` : `${twelve}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/** "2026-01-02" -> "Friday, January 2". The weekday is computed, never recalled. */
function friendlyDate(value) {
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(value ?? '');
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

const AR_NUMBER_WORDS = {
  'صفر': '0', 'واحد': '1', 'واحدة': '1', 'اثنين': '2', 'اثنان': '2', 'ثلاثة': '3',
  'أربعة': '4', 'اربعة': '4', 'خمسة': '5', 'ستة': '6', 'سبعة': '7', 'ثمانية': '8',
  'تسعة': '9', 'عشرة': '10',
};

/**
 * A confirmation reference is only useful to an agent as something it can quote
 * back, so "أربعة أربعة سبعة واحد" and "٤٤٧١" both become "4471".
 */
function normalizeReference(value) {
  if (value == null) return null;
  let text = String(value).trim();
  if (!text) return null;
  text = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const words = text.split(/[\s\-–—،,]+/).filter(Boolean);
  if (words.length > 1 && words.every((word) => AR_NUMBER_WORDS[word])) {
    return words.map((word) => AR_NUMBER_WORDS[word]).join('');
  }
  return text;
}

function clean(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

function toInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

/** Models wrap JSON in prose or fences. Dig the object out without trusting it. */
export function parseJsonLoose(text) {
  if (!text) return null;
  if (typeof text === 'object') return text;
  const fenced = String(text).match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], String(text)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/**
 * The line a builder reads first: how long, how much, how fast. It answers the
 * first question anyone asks about a phone API, on the result itself.
 */
export function badgeFor(result) {
  const parts = [];
  const seconds = Number(result.duration_seconds ?? 0);
  if (seconds > 0) parts.push(seconds >= 60 ? `${Math.floor(seconds / 60)} m ${seconds % 60} s` : `${seconds} s`);
  const total = result.cost?.total_usd;
  if (total != null) parts.push(`$${total}`);
  // Below 10 ms the number is timer noise, not a measurement worth printing.
  const p50 = result.latency?.first_token_p50_ms;
  if (p50 != null && p50 >= 10) parts.push(`p50 response ${(p50 / 1000).toFixed(2)} s`);
  return parts.join(' · ');
}
