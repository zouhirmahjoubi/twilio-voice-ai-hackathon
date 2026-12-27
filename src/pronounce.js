/**
 * How to say the names on this particular call.
 *
 * Conversation Relay has no pronunciation dictionary parameter (checked
 * against the <ConversationRelay> noun, 2026-12-27), so a name is pronounced
 * correctly in two places: the prompt tells the model the phonetic spelling to
 * use, and any line this service speaks itself is substituted before it is sent
 * to the voice. Text the model streams is not substituted, because a word can
 * be split across tokens.
 */

export const PRONOUNCE_MAX_ENTRIES = 20;

/** { "Chez Amine": "shay ah-meen" } -> {ok, map} */
export function parsePronunciation(input) {
  if (input == null) return { ok: true, map: {} };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['`pronounce` must be an object of {"word to say": "how to say it"}.'] };
  }
  const entries = Object.entries(input);
  if (entries.length > PRONOUNCE_MAX_ENTRIES) {
    return { ok: false, errors: [`\`pronounce\` holds at most ${PRONOUNCE_MAX_ENTRIES} entries.`] };
  }
  const errors = [];
  const map = {};
  for (const [word, say] of entries) {
    const key = String(word ?? '').trim();
    const value = String(say ?? '').trim();
    if (!key) errors.push('`pronounce` has an empty word.');
    else if (!value) errors.push(`\`pronounce["${key}"]\` needs a spoken form, for example "shay ah-meen".`);
    else if (value.length > 60) errors.push(`\`pronounce["${key}"]\` is longer than 60 characters.`);
    else map[key] = value;
  }
  return errors.length ? { ok: false, errors } : { ok: true, map };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replace every whole-word occurrence of a key with its spoken form. */
export function applyPronunciation(text, map = {}) {
  let output = String(text ?? '');
  for (const [word, say] of Object.entries(map ?? {})) {
    if (!word) continue;
    output = output.replace(new RegExp(`\\b${escape(word)}\\b`, 'gi'), say);
  }
  return output;
}

/** Prompt lines that tell the model how to say the hard words. */
export function pronunciationRules(map = {}) {
  const entries = Object.entries(map ?? {});
  if (entries.length === 0) return '';
  const lines = entries.map(([word, say]) => `- Say "${word}" as "${say}".`);
  return `\nPRONUNCIATION\n${lines.join('\n')}\n`;
}
