/**
 * What Twilio Conversation Relay can actually speak, checked against Twilio's
 * own voice table on 2026-12-27.
 *
 * Arabic: the only Arabic voices are Modern Standard Arabic (Google, ar-XA) and
 * Gulf Arabic (Amazon Polly, ar-AE). There is no Moroccan Darija voice, from any
 * provider. So an Arabic call is spoken in MSA: Moroccans understand it, but it
 * is not how they talk, and a Darija reply from the caller is transcribed
 * approximately. The agent understands Darija and answers in simple MSA, which
 * is the best a phone line can do today. Nothing here claims Darija speech.
 *
 * French: fr-FR, standard voices, no caveat worth a warning.
 */
export const LANGUAGES = {
  en: {
    code: 'en',
    bcp47: 'en-US',
    label: 'English',
    native: 'English',
    dir: 'ltr',
    ttsProvider: 'ElevenLabs',
    voice: '',
    transcriptionProvider: 'Deepgram',
    speechModel: 'nova-3-general',
    instruction: 'Speak English.',
    note: null,
    // If ElevenLabs fails mid-call, Twilio switches to Google and the caller
    // keeps talking to the same agent. Verified against Twilio's failover docs.
    failover: { ttsProvider: 'Google', voice: 'en-US-Neural2-J', transcriptionProvider: 'Google', speechModel: 'telephony' },
  },
  fr: {
    code: 'fr',
    bcp47: 'fr-FR',
    label: 'French',
    native: 'Français',
    dir: 'ltr',
    ttsProvider: 'ElevenLabs',
    voice: '',
    transcriptionProvider: 'Deepgram',
    speechModel: 'nova-3-general',
    instruction:
      'Speak French, the clear standard French a Moroccan assistant uses on the phone in Casablanca. Keep sentences short and plain.',
    note: null,
    failover: { ttsProvider: 'Google', transcriptionProvider: 'Google' },
  },
  ar: {
    code: 'ar',
    bcp47: 'ar-XA',
    label: 'Arabic (Modern Standard)',
    native: 'العربية',
    dir: 'rtl',
    ttsProvider: 'Google',
    voice: 'ar-XA-Chirp3-HD-Aoede',
    transcriptionProvider: 'Google',
    speechModel: '',
    instruction: [
      'Speak Modern Standard Arabic (fusha): short, plain sentences, no literary constructions, no proverbs.',
      'The person you are calling will probably answer in Moroccan Darija. Understand it, and answer in simple MSA.',
      'Say numbers, times and dates as words, the way a person says them out loud.',
    ].join(' '),
    note:
      'Arabic is spoken in Modern Standard Arabic, the only Arabic voice Twilio offers. There is no Moroccan Darija voice: the agent understands Darija and answers in MSA, and a Darija speaker is transcribed approximately. French and English calls are unaffected.',
    // Primary is Google MSA, so the backup is Polly's Gulf Arabic voice. It is a
    // different dialect, and still better than a dropped call.
    failover: { ttsProvider: 'Amazon', voice: 'Hala-Neural', transcriptionProvider: 'Google', speechModel: 'telephony' },
  },
};

export const LANGUAGE_CODES = Object.keys(LANGUAGES);

export function resolveLanguage(code) {
  const key = String(code ?? 'en').trim().toLowerCase().slice(0, 2);
  return LANGUAGES[key] ?? null;
}

/**
 * Automatic detection. `transcriptionLanguage="multi"` makes the speech
 * recogniser classify each utterance and attach a BCP-47 tag to every prompt
 * (verified against Twilio's websocket-messages docs, 2026-12-27).
 */
export const AUTO_LANGUAGE = 'auto';

/** "fr-CA" or "fr" -> "fr", when we have a voice for it. */
export function codeForTag(tag) {
  const key = String(tag ?? '').trim().toLowerCase().slice(0, 2);
  return LANGUAGES[key] ? key : null;
}

export function languageProfile(code) {
  return resolveLanguage(code) ?? LANGUAGES.en;
}
