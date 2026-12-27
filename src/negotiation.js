/**
 * An assistant that asks, instead of booking the first thing offered.
 *
 * Three things are worth asking on almost every business call: is there a
 * cheaper or earlier slot, what is the cancellation policy, and can they send
 * the confirmation in writing. A fourth is worth asking on a garage or a
 * clinic: is this the person who can actually answer.
 *
 * The prompt asks. This module also checks the transcript afterwards, because a
 * rule in a prompt is a hope and a check is a fact.
 */

export const NEGOTIATION_TOPICS = ['cheapest_slot', 'cancellation_policy', 'written_confirmation'];

export const DEFAULT_POLICY = {
  cheapest_slot: true,
  cancellation_policy: true,
  written_confirmation: false,
};

/**
 * Normalise what the caller asked for. `negotiation: true` means the defaults;
 * an object turns individual topics on and off; asking only for a person turns
 * no topic on by itself.
 */
export function negotiationPlan({ negotiation = null, askFor = null } = {}) {
  if (negotiation == null && !askFor) return null;
  const policy = { cheapest_slot: false, cancellation_policy: false, written_confirmation: false };
  if (negotiation === true) Object.assign(policy, DEFAULT_POLICY);
  else if (negotiation && typeof negotiation === 'object') {
    for (const topic of NEGOTIATION_TOPICS) {
      if (typeof negotiation[topic] === 'boolean') policy[topic] = negotiation[topic];
      else if (DEFAULT_POLICY[topic] && negotiation[topic] == null) policy[topic] = DEFAULT_POLICY[topic];
    }
  }
  return { ...policy, ask_for: askFor ? String(askFor).trim() : null };
}

const ASKED = {
  cheapest_slot: [
    'cheaper', 'cheapest', 'other time', 'another time', 'earlier', 'later', 'any other', 'best price', 'any discount',
    'moins cher', 'autre horaire', 'plus tôt', 'أرخص', 'وقت آخر', 'أبكر',
  ],
  cancellation_policy: [
    'cancel', 'cancellation', 'if we cannot make it', 'if we can not make it', 'policy', 'refund', 'deposit back',
    'annul', 'annulation', 'إلغاء', 'سياسة',
  ],
  written_confirmation: [
    'in writing', 'by email', 'send me', 'confirmation email', 'written', 'par email', 'écrit', 'بالبريد', 'كتابي',
  ],
};

/** Did the agent actually ask about this? It only counts if the agent said it. */
export function askedAbout(transcript = [], topic) {
  const markers = ASKED[topic] ?? [];
  return transcript.some(
    (turn) => turn.role === 'agent' && markers.some((marker) => String(turn.text ?? '').toLowerCase().includes(marker)),
  );
}

/** What the policy asked for, what the call actually asked, and what it missed. */
export function negotiationCheck(transcript = [], plan = null) {
  if (!plan) return null;
  const wanted = NEGOTIATION_TOPICS.filter((topic) => plan[topic]);
  const asked = wanted.filter((topic) => askedAbout(transcript, topic));
  return {
    wanted,
    asked,
    missing: wanted.filter((topic) => !asked.includes(topic)),
    asked_for_person: plan.ask_for ? askedForPerson(transcript, plan.ask_for) : null,
  };
}

function askedForPerson(transcript, role) {
  const needle = String(role).toLowerCase();
  return transcript.some(
    (turn) => turn.role === 'agent' && String(turn.text ?? '').toLowerCase().includes(needle),
  );
}

/** The prompt lines for this policy. */
export function negotiationRules(plan) {
  if (!plan) return '';
  const lines = [];
  if (plan.ask_for) lines.push(`- Ask for the ${plan.ask_for} first: the person who answers may not be able to answer.`);
  if (plan.cheapest_slot) lines.push('- Ask whether there is a cheaper or earlier option before you accept the first one offered.');
  if (plan.cancellation_policy) lines.push('- Ask what the cancellation policy is, and note it.');
  if (plan.written_confirmation) lines.push('- Ask them to send the confirmation in writing, and note whether they agreed.');
  if (!lines.length) return '';
  return `\nASK, DO NOT JUST ACCEPT\n${lines.join('\n')}\n`;
}
