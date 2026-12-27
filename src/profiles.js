/**
 * Regional profiles.
 *
 * Morocco is the home market and no competitor tunes for it: businesses answer
 * in French, the people in them speak Darija, and the person who asked for the
 * call wants the answer in Arabic. A profile is those three facts in one line,
 * because spelling them out in every request is how a product stays generic.
 *
 * There is no Darija voice on Twilio. The profile never claims one: the call is
 * spoken in French or Modern Standard Arabic, and Darija is understood.
 */

export const PROFILES = {
  morocco: {
    name: 'morocco',
    description: 'French on the line, Darija understood, the answer written in Arabic.',
    language: 'fr',
    result_language: 'ar',
    notes: [
      'The business will probably answer in French, and may slip into Moroccan Darija. Understand both.',
      'If they greet you in Darija ("salam", "labas", "bikhir"), answer the greeting briefly in the same register, then continue in clear French.',
      'If they speak to you in Arabic, answer in simple Modern Standard Arabic, not in Darija: the voice is MSA and a Darija sentence read by it sounds wrong.',
      'Write the summary in Arabic for the person who asked for the call.',
    ],
    caveat:
      'No Darija voice exists on Twilio. The agent understands Darija and speaks French or Modern Standard Arabic; a Darija answer is transcribed approximately.',
  },
};

export function getProfile(name) {
  return PROFILES[String(name ?? '').trim().toLowerCase()] ?? null;
}

/**
 * Apply a profile to a request body. Anything the caller set wins: a profile is
 * a default, not an override.
 */
export function applyProfile(body = {}) {
  const profile = getProfile(body.profile);
  if (body.profile != null && !profile) {
    return { ok: false, errors: [`Unknown profile "${body.profile}". Available: ${Object.keys(PROFILES).join(', ')}.`] };
  }
  if (!profile) return { ok: true, body, profile: null };
  return {
    ok: true,
    profile,
    body: {
      ...body,
      language: body.language ?? profile.language,
      result_language: body.result_language ?? profile.result_language,
    },
  };
}

/** The prompt lines a profile adds. */
export function profileRules(profileName) {
  const profile = getProfile(profileName);
  if (!profile) return '';
  return `\nTHE LOCAL WAY\n${profile.notes.map((note) => `- ${note}`).join('\n')}\n`;
}
