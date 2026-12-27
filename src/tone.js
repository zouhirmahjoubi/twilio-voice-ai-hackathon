/**
 * How the agent sounds on the line.
 *
 * A garage and a dental clinic do not want the same voice. This is a config
 * line, not a rewrite: the same prompt, three ways of saying it.
 */

export const TONES = ['terse', 'warm', 'formal'];

const PROFILES = {
  terse: {
    name: 'terse',
    instruction:
      'Be brief. One short sentence per turn, no small talk, no filler. Say what you need and stop. Politeness is not padding.',
  },
  warm: {
    name: 'warm',
    instruction:
      'Be friendly and human. One short greeting, a thank you when it fits, and one or two sentences per turn. Never gushing, never chatty enough to slow the call down.',
  },
  formal: {
    name: 'formal',
    instruction:
      'Be formal and precise. Full sentences, no contractions, no slang. Use "sir" or "madam" only if the person uses a title first. Never casual.',
  },
};

export function toneProfile(name) {
  return PROFILES[String(name ?? '').toLowerCase()] ?? PROFILES.warm;
}
