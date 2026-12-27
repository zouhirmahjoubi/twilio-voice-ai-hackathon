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
export function normalizeToken(token) {
  return String(token ?? '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s*%\s*/g, ' percent ');
}
