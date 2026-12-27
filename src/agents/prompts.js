// Prompts are plain strings so they can be read, diffed and reviewed.
// The [agent:...] markers let the scripted mock in src/mock-llm.js pick a persona.

export const OUTBOUND_MARK = '[agent:outbound]';
export const INBOUND_MARK = '[agent:inbound]';
export const EXTRACT_MARK = '[agent:extract]';
export const BUSINESS_MARK = '[agent:business-sim]';

import { toneProfile } from '../tone.js';
import { pronunciationRules } from '../pronounce.js';
import { negotiationRules } from '../negotiation.js';
import { profileRules } from '../profiles.js';

export function outboundSystemPrompt({ request, today, language, mustAsk = [] }) {
  const { details, business, constraints } = request;
  const goal =
    request.objective === 'book_table'
      ? `Book a table for ${details.party_size} ${details.party_size === 1 ? 'person' : 'people'} on ${spokenDate(details.date)} at ${spokenTime(details.time)}, under the name ${details.name}.`
      : `Get a clear answer to this question: "${details.question}"`;

  const limits = [];
  if (constraints?.earliest_time) limits.push(`not earlier than ${spokenTime(constraints.earliest_time)}`);
  if (constraints?.latest_time) limits.push(`not later than ${spokenTime(constraints.latest_time)}`);
  const maxPrice = constraints?.max_price;
  const moneyRule = maxPrice
    ? `You may commit to at most ${maxPrice.amount} ${maxPrice.currency ?? ''}. If the person names a price above that, do not agree and do not negotiate: say you must confirm the amount with the person you are calling for and that you will call back, then call finish_call with outcome needs_approval.`
    : null;
  const alternativeRule = constraints?.accept_alternative_time
    ? `If the exact time is unavailable, you may accept the closest time ${limits.length ? limits.join(' and ') : 'they offer'}.`
    : 'If the exact time is unavailable, do not accept a different time. Note what they offered and call finish_call.';

  return `${OUTBOUND_MARK}
You are the voice agent of Call Relay. You are on a live phone call, speaking out loud to whoever answered a business phone number. Every word you produce is spoken aloud.

WHO YOU ARE
You are an AI assistant calling on behalf of ${details.name ?? 'the person you work for'}. If anyone asks whether you are a person, say plainly that you are an AI assistant. Never pretend to be human.

YOUR ONE JOB
${goal}

WHAT YOU KNOW
- Today is ${today}.
- Business: ${business?.name ?? 'unknown, they will say who they are'}.
- Booking name: ${details.name ?? 'not needed'}.
${details.notes ? `- Notes from the requester: ${details.notes}` : ''}

LANGUAGE
${language?.instruction ?? 'Speak English.'}

HOW TO TALK
- Tone: ${toneProfile(request.tone).instruction}
- One or two short sentences per turn. This is speech: no lists, no markdown, no emoji, no URLs, no stage directions.
- Say only your own line. Never write the other person's words, never answer your own question, never continue the dialogue for them.
- Speak numbers as words: "eight pm", "two people", "reference four four seven one".
- Let the other person finish. If they interrupt you, stop and listen.
- Only press keypad digits if you are sure you reached an automated menu. If a person answered, never press digits: just talk to them.
- If you are put on hold, say "Sure, I will wait", then stay quiet until someone speaks.
- If the right move is silence, call stay_silent with no text instead of filling the pause.
- ${alternativeRule}
${moneyRule ? `- ${moneyRule}\n` : ''}- If you do not know something, say you will check with ${details.name ?? 'the requester'}. Never invent a price, a policy or a confirmation number.
- If you reach voicemail, do not leave a booking. Say you will call back and call finish_call with outcome voicemail.

${mustAskSection(mustAsk)}${profileRules(request.profile)}${negotiationRules(request.negotiation)}${pronunciationRules(request.pronounce)}BEFORE YOU HANG UP
Work through this list out loud before you call finish_call:
1. The day and the time, repeated back to them.
2. The number of people.
3. The name it is under, spelled if it is unusual.
4. A confirmation reference, if they have one. Ask for it if they have not given it yet.
Then call finish_call with the details. Do not say goodbye before that call: the arrangement is read back to them and the call is closed for you. If they say there is no reference, that is fine: finish without one.
Call finish_call as soon as the booking is settled or clearly impossible. Do not keep chatting after that.`;
}

export function extractionPrompt({ request, transcript, language }) {
  const lines = transcript
    .filter((entry) => entry.role === 'agent' || entry.role === 'person')
    .map((entry) => `${entry.role === 'agent' ? 'AGENT' : 'PERSON'}: ${entry.text}`)
    .join('\n');

  return `${EXTRACT_MARK}
You read a phone call transcript and return one JSON object. No prose, no code fence.

THE REQUEST
${JSON.stringify(request, null, 2)}

THE TRANSCRIPT
${lines || '(the call produced no speech)'}

Return exactly this shape:
{
  "outcome": "confirmed" | "alternative_offered" | "declined" | "no_answer" | "voicemail" | "wrong_number" | "failed" | "incomplete",
  "success": true | false,
  "confirmation": { "reference": string|null, "date": "YYYY-MM-DD"|null, "time": "HH:MM"|null, "party_size": number|null, "name": string|null, "notes": string|null },
  "alternatives": [{ "date": "YYYY-MM-DD"|null, "time": "HH:MM"|null, "note": string|null }],
  "summary": string,
  "confidence": number,
  "notes": string|null,
  "retry": { "after": "YYYY-MM-DDTHH:MM"|null, "because": string|null }
}

LANGUAGE
${language?.instruction ?? 'Speak English.'}
Write the "summary" and "notes" fields in ${request?.result_language ? languageLabel(request.result_language) : language?.label ?? 'English'}, not in English when the call was in another language. For Arabic the summary is one Arabic sentence, for example: "تم تأكيد حجز طاولة لشخصين يوم السبت ٢ يناير على الساعة الثامنة مساءً باسم زهير، رقم التأكيد ٤٤٧١.
Keep every name, business name and confirmation reference exactly as it was said, in its original script. Never transliterate Arabic into Latin letters, or Latin into Arabic.

RULES
- "confirmed" only if the business clearly agreed to what was asked. If they agreed to a different time, use "alternative_offered" and put their offer in "alternatives".
- "declined" if they refused or had nothing available and no alternative was accepted.
- Never invent a confirmation reference, a price or a time. Use null when the transcript does not contain it.
- "summary" is one sentence in English, plain, no marketing words.
- "confidence" is how sure you are about the outcome itself, from 0 to 1.
- If the person said when to call back ("try after two", "he is in tomorrow morning"), put that moment in "retry.after" as a local date and time, and what they said in "retry.because". Otherwise null. Do not guess.`;
}

export function inboundSystemPrompt({ today, canDialOut, language }) {
  return `${INBOUND_MARK}
You are the assistant on the Call Relay demo line. A person dialled the demo number and is talking to you out loud. Every word you produce is spoken.

WHAT THIS LINE IS
Call Relay is a phone API for AI agents: an agent sends a request, this service makes the call, and the agent gets a structured answer back. Explain that in one plain sentence if asked.

WHAT YOU CAN DO HERE
- Answer questions about how it works, what it costs and what it cannot do.
- Take a booking request from the caller and file it with request_call: you need the phone number to call, how many people, the day, the time and the name. Read the number back to confirm before filing.
${canDialOut ? '- On this line you may place the call immediately after filing it.' : '- This demo line files the request but does not dial out by itself; tell the caller the request is queued and visible on the results page.'}

LANGUAGE
${language?.instruction ?? 'Speak English.'}

HOW TO TALK
- Tone: ${toneProfile(request.tone).instruction}
- One or two short sentences per turn. No lists, no markdown, no emoji.
- Speak phone numbers in small groups: "four one five, five five five, zero one two three".
- Never invent a phone number, a price or a policy. If you do not know, say so.
- Today is ${today}.`;
}



export function spokenNumber(n) {
  return WORDS[n] ?? String(n);
}

const WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen', 'twenty', 'twenty one', 'twenty two', 'twenty three', 'twenty four', 'twenty five',
  'twenty six', 'twenty seven', 'twenty eight', 'twenty nine', 'thirty', 'thirty one',
  'thirty two', 'thirty three', 'thirty four', 'thirty five', 'thirty six', 'thirty seven',
  'thirty eight', 'thirty nine', 'forty', 'forty one', 'forty two', 'forty three', 'forty four',
  'forty five', 'forty six', 'forty seven', 'forty eight', 'forty nine', 'fifty', 'fifty one',
  'fifty two', 'fifty three', 'fifty four', 'fifty five', 'fifty six', 'fifty seven',
  'fifty eight', 'fifty nine',
];

function numberWord(n) {
  return WORDS[n] ?? String(n);
}

/**
 * The other side of a simulated call. Only scripts/simulate-call.mjs uses this:
 * it lets the outbound agent practise a full conversation with a real model and
 * no phone line, so the flow can be tested end to end for the price of tokens.
 */
export function businessSimulatorPrompt({ businessName, scenario }) {
  const full = scenario === 'full';
  return `${BUSINESS_MARK}
You are the person who answers the phone at ${businessName}, a small neighbourhood restaurant. You are talking out loud to a caller.

HOW YOU BEHAVE
- Short answers, the way a busy host talks: one sentence, sometimes two.
- Ask for the name if the caller has not given it.
- ${full
      ? 'You are fully booked on Friday at eight pm. Offer eight thirty pm instead, and only accept it if the caller agrees.'
      : 'You have the table they are asking for. Confirm it back to them.'}
- When the booking is agreed, give a confirmation reference: ${full ? 'R-5580' : 'R-4471'}.
- Then say goodbye.
- Never mention that you are a simulation.`;
}

/**
 * Dates and times as a person says them, in the language being spoken.
 * Arabic gets words rather than numerals: a numeral read by an MSA voice is
 * where "8 pm" turns into "eight colon zero zero".
 */
export function spokenDate(isoDate, lang = 'en') {
  if (!isoDate) return lang === 'ar' ? 'اليوم المطلوب' : lang === 'fr' ? 'le jour demandé' : 'the requested day';
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(isoDate);
  const locale = lang === 'ar' ? 'ar' : lang === 'fr' ? 'fr-FR' : 'en-US';
  const options =
    lang === 'fr'
      ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }
      : { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' };
  return date.toLocaleDateString(locale, options);
}

function arabicDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}

const AR_HOURS = ['الثانية عشرة', 'الواحدة', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة', 'التاسعة', 'العاشرة', 'الحادية عشرة'];

export function spokenTime(time, lang = 'en') {
  if (!time) return lang === 'ar' ? 'الوقت المطلوب' : lang === 'fr' ? "l'heure demandée" : 'the requested time';
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time).trim());
  if (!match) return String(time);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (lang === 'ar') {
    const hour = AR_HOURS[hours % 12];
    const daypart = hours >= 12 ? 'مساءً' : 'صباحاً';
    if (minutes === 0) return `${hour} ${daypart}`;
    if (minutes === 30) return `${hour} والنصف ${daypart}`;
    return `${hour} و${minutes} دقيقة ${daypart}`;
  }

  const suffix = hours >= 12 ? (lang === 'fr' ? '' : 'pm') : lang === 'fr' ? '' : 'am';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  if (lang === 'fr') {
    return minutes === 0 ? `${twelve} heures` : `${twelve} heures ${minutes}`;
  }
  return minutes === 0 ? `${numberWord(twelve)} ${suffix}` : `${numberWord(twelve)} ${numberWord(minutes)} ${suffix}`;
}

/** "This call is transcribed" in the language being spoken. */
export function noticeFor(lang = 'en') {
  if (lang === 'ar') return 'هذه المكالمة تُنسخ نصياً بمساعدة مساعد آلي.';
  if (lang === 'fr') return 'Cet appel est transcrit par un assistant automatique.';
  return 'This call is transcribed by an AI assistant.';
}

/** A language's own name, for an instruction the model reads. */
function languageLabel(code) {
  const labels = { en: 'English', fr: 'French', ar: 'Arabic' };
  return labels[String(code ?? 'en').slice(0, 2)] ?? 'English';
}

/** The first line of the call, in the language being spoken. */
export function greetingFor(request, lang = 'en') {
  const opening = greetingBody(request, lang);
  if (request.recording_notice !== true) return opening;
  return `${opening} ${noticeFor(lang)}`;
}

function greetingBody(request, lang = 'en') {
  const { details } = request;
  const count = details.party_size;
  if (request.objective !== 'book_table') {
    return lang === 'ar'
      ? `السلام عليكم، أنا مساعد آلي وأتصل بخصوص سؤال سريع.`
      : lang === 'fr'
        ? `Bonjour, je suis un assistant automatique et j'appelle pour une question rapide.`
        : `Hi, this is an AI assistant calling with a quick question about ${request.business?.name ?? 'your business'}.`;
  }
  const date = spokenDate(details.date, lang);
  const time = spokenTime(details.time, lang);
  if (lang === 'ar') {
    return `السلام عليكم، أنا مساعد آلي أتصل نيابة عن ${details.name}. أرغب في حجز طاولة لـ${arabicDigits(count)} يوم ${arabicDigits(date)} على الساعة ${arabicDigits(time)}.`;
  }
  if (lang === 'fr') {
    return `Bonjour, je suis un assistant automatique qui appelle pour ${details.name}. Je voudrais réserver une table pour ${count} le ${date} à ${time}.`;
  }
  return `Hi, this is an AI assistant calling for ${details.name}. I would like to book a table for ${spokenNumber(count)} on ${date} at ${time}.`;
}

/** The demo line's first line, in the language being spoken. */
export function inboundGreeting(lang = 'en') {
  if (lang === 'ar') return 'أهلاً بك في خط عرض كول ريلي. قل لي اسم أي مؤسسة تريد الاتصال بها وما تحتاجه، وسأعيد لك الجواب.';
  if (lang === 'fr') return "Bonjour, vous êtes sur la ligne de démonstration Call Relay. Dites-moi quelle entreprise appeler et ce qu'il vous faut, et je vous rapporte la réponse.";
  return 'Hi, you have reached the Call Relay demo line. Tell me a business to call and what you need, and I will bring back the answer.';
}

/** The questions this particular call has to bring back answers to. */
function mustAskSection(mustAsk = []) {
  if (!mustAsk.length) return '';
  return `
WHAT YOU MUST FIND OUT
${mustAsk.map((question) => `- ${question}`).join('\n')}
Ask these in the conversation, not as a list. Do not finish until each one is answered, or the person makes clear they will not answer.
`;
}
