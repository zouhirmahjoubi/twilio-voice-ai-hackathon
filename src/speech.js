/**
 * Text that is about to be spoken, made speakable.
 *
 * Models write "$180.50", "user@example.com", "3.5%" and "HTTP", and a voice
 * reads them badly. Numbers as words are the model's job (the prompt asks for
 * it); this handles the symbols and formats that keep slipping through.
 */
export function normalizeForSpeech(text) {
  return String(text ?? '')
    .replace(/[*_`#]+/g, '')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/\$\s*(\d+)(?:\.(\d{1,2}))?/g, (_, whole, cents) =>
      cents ? `${whole} dollars and ${cents} cents` : `${whole} dollars`,
    )
    .replace(/\b([A-Z]{2,6})\b/g, (acronym) => acronym.split('').join(' '))
    .replace(/(\w)@(\w)/g, '$1 at $2')
    .replace(/\.(com|org|net|ma|fr)\b/g, ' dot $1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The cheap per-token pass, safe to run on a stream without buffering a sentence. */
const FAREWELLS = [
  'goodbye', 'good bye', 'bye now', 'bye bye', 'have a good day', 'have a good evening',
  'thank you, goodbye', 'thanks, goodbye', 'talk to you soon',
  'إلى اللقاء', 'وداعا', 'شكرا، إلى اللقاء',
  'au revoir', 'bonne journée', 'bonne soirée', 'à bientôt',
];

const HOLD_PHRASES = [
  'please hold', 'hold on', 'one moment please', 'your call is important',
  'all of our agents are busy', 'please stay on the line', 'musique', 'attendez',
  'الرجاء الانتظار', 'انتظر لحظة', 'جميع موظفينا مشغولون',
];

/** Is the other side putting us on hold? Hold time is where minutes burn. */
export function isHoldPhrase(text) {
  const lower = String(text ?? '').toLowerCase();
  return HOLD_PHRASES.some((phrase) => lower.includes(phrase));
}

/** Does this reply end the call? Models loop on goodbyes otherwise. */
export function isFarewell(text) {
  const tail = String(text ?? '').trim().toLowerCase().slice(-80);
  return FAREWELLS.some((phrase) => tail.includes(phrase));
}

export function normalizeToken(token) {
  return String(token ?? '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s*%\s*/g, ' percent ');
}
