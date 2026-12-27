/**
 * A scripted restaurant, for dry runs and tests.
 *
 * It is not a model. It is a small rule engine that answers like the person on
 * the other end of the phone: it has opening hours, tables at some times and
 * not others, a reference format, and moods. That makes a whole call repeatable
 * for zero dollars, which is the only way to rehearse a demo twenty times.
 */

const SCENARIOS = {
  receptionist: {
    greeting: 'Chez Amine, good evening.',
    availability: ['19:00', '19:30', '20:00', '20:30'],
    mood: 'friendly',
  },
  full: {
    greeting: 'Chez Amine, good evening.',
    availability: ['18:30', '21:30'],
    mood: 'friendly',
  },
  voicemail: {
    greeting: 'You have reached Chez Amine. Our hours are Tuesday to Sunday, six pm to eleven pm. Please leave a message after the tone.',
    availability: [],
    mood: 'machine',
  },
  ivr: {
    greeting: 'Thank you for calling Chez Amine. For reservations, press one. For our hours and address, press two.',
    availability: ['20:00'],
    mood: 'ivr',
    menu: { 1: 'Reservations, how can I help?' },
  },
  angry: {
    greeting: 'Chez Amine.',
    availability: [],
    mood: 'angry',
  },
};

export function createCounterparty({ scenario = 'receptionist', businessName = 'Chez Amine', reference = 'R-4471' } = {}) {
  const config = SCENARIOS[scenario] ?? SCENARIOS.receptionist;
  const state = { turns: 0, menuHandled: false, nameHeard: null, referenceGiven: false };

  return {
    scenario,
    greeting: config.greeting,

    /** @returns {{text: string, digits?: string, hangup?: boolean}} */
    respond(agentText = '') {
      const text = String(agentText).toLowerCase();
      state.turns += 1;

      if (config.mood === 'machine') {
        return state.turns === 1
          ? { text: '[tone]', hangup: false }
          : { text: 'Please leave your message after the tone.', hangup: true };
      }

      if (config.mood === 'ivr' && !state.menuHandled) {
        // The agent is expected to press a digit; if it just talks, the menu repeats.
        state.menuHandled = true;
        return { text: 'For reservations, press one. For our hours and address, press two.' };
      }

      if (config.mood === 'angry') {
        return { text: "I don't take bookings from robots. Don't call again.", hangup: true };
      }

      const askedName = /name|باسم|اسم/i.test(agentText);
      const askedReference = /reference|confirmation|تأكيد|رقم/i.test(agentText);

      if (askedName && !state.nameHeard) {
        const match = agentText.match(/(?:name is|under|باسم)\s+([\p{L}][\p{L}\s.'-]{1,30}?)(?=[,.;!?]|$)/iu);
        state.nameHeard = match?.[1]?.trim() ?? null;
        return { text: state.nameHeard ? `${state.nameHeard}. And how many people?` : 'And the name?' };
      }

      if (askedReference && !state.referenceGiven) {
        state.referenceGiven = true;
        return { text: `Your reference is ${reference}. See you then.`, hangup: true };
      }

      const wanted = parseTime(agentText);
      if (wanted) {
        if (config.availability.includes(wanted)) {
          return { text: `${wanted} works. And the name?` };
        }
        const next = config.availability[0];
        return next
          ? { text: `${wanted} is fully booked. I could do ${next}. Would that work?` }
          : { text: 'We are fully booked that evening, I am sorry.' };
      }

      if (state.turns >= 4) {
        return { text: 'Let me take your number and call you back.', hangup: true };
      }
      return { text: 'Sorry, could you repeat that?' };
    },
  };
}

export const COUNTERPARTY_SCENARIOS = Object.keys(SCENARIOS);

const HOUR_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, noon: 12, midnight: 12,
};

/**
 * Read a time out of what the agent said. Agents say times as words ("eight pm"),
 * so digits alone are not enough.
 */
export function parseTime(text) {
  const source = String(text ?? '').toLowerCase();
  const words = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight';
  const minutes = 'thirty|fifteen|forty five|forty-five';

  // "at eight pm" beats "for two" and "eight pm": the preposition is the signal.
  const patterns = [
    new RegExp(`(?:at|à|a)\\s+(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)`),
    new RegExp(`\\b(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)\\b`),
    new RegExp(`(?:at|à|a)\\s+(${words})(?:\\s+(${minutes}))?\\s*(am|pm)?`),
    new RegExp(`\\b(${words})(?:\\s+(${minutes}))?\\s*(am|pm)\\b`),
  ];

  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (!match) continue;
    const rawHour = match[1];
    const hour = /^\d+$/.test(rawHour) ? Number(rawHour) : HOUR_WORDS[rawHour];
    if (!hour) continue;
    const rawMinutes = match[2];
    const minuteCount = /^\d+$/.test(rawMinutes ?? '')
      ? Number(rawMinutes)
      : rawMinutes === 'thirty' ? 30
        : rawMinutes === 'fifteen' ? 15
          : rawMinutes === 'forty five' || rawMinutes === 'forty-five' ? 45
            : 0;
    const meridiem = match[3] ?? (hour >= 1 && hour <= 6 ? 'pm' : null);
    if (!meridiem) continue;
    return toHHMM(hour, minuteCount, meridiem);
  }
  return null;
}

function toHHMM(hour, minutes, meridiem) {
  const pm = meridiem === 'pm';
  const hour24 = pm && hour < 12 ? hour + 12 : !pm && hour === 12 ? 0 : hour;
  return `${String(hour24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}
