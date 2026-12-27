export const FINISH_CALL_TOOL = {
  type: 'function',
  function: {
    name: 'finish_call',
    description:
      'End the call and report what happened. Call this once the booking is settled, refused, or impossible. Never call it while someone is still talking.',
    parameters: {
      type: 'object',
      properties: {
        outcome: {
          type: 'string',
          enum: ['confirmed', 'alternative_offered', 'declined', 'no_answer', 'voicemail', 'wrong_number', 'failed', 'incomplete'],
          description: 'What happened on the call.',
        },
        reference: { type: 'string', description: 'Confirmation or reservation reference the business gave, verbatim. Omit if they gave none.' },
        date: { type: 'string', description: 'Confirmed date as YYYY-MM-DD.' },
        time: { type: 'string', description: 'Confirmed time as 24-hour HH:MM.' },
        party_size: { type: 'integer', description: 'Confirmed number of people.' },
        name: { type: 'string', description: 'Name the booking is under.' },
        alternatives: {
          type: 'array',
          description: 'Times or dates the business offered instead, when the exact request was unavailable.',
          items: {
            type: 'object',
            properties: {
              date: { type: 'string' },
              time: { type: 'string' },
              note: { type: 'string' },
            },
          },
        },
        notes: { type: 'string', description: 'Anything the requester must know: deposit, dress code, last seating.' },
      },
      required: ['outcome'],
    },
  },
};

export const PRESS_DIGITS_TOOL = {
  type: 'function',
  function: {
    name: 'press_digits',
    description:
      'Press keys on a phone keypad. Use it only when a recorded menu is clearly offering options ("press one for reservations"). Never press digits while a person is talking to you.',
    parameters: {
      type: 'object',
      properties: {
        digits: { type: 'string', description: 'The digits to send, for example "1" or "1ww2".' },
      },
      required: ['digits'],
    },
  },
};

export const ASK_REQUESTER_TOOL = {
  type: 'function',
  function: {
    name: 'ask_requester',
    description:
      'Ask the person who requested this call a quick question when you are about to agree to something they did not specify, such as a different time or a deposit. Use it before you commit, not after.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question, short and specific.' },
      },
      required: ['question'],
    },
  },
};

export const REQUEST_CALL_TOOL = {
  type: 'function',
  function: {
    name: 'request_call',
    description:
      'File a call request from what the caller just told you. Only call this once you have the number, the party size, the day, the time and the name.',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Phone number to call, E.164 like +14155550123.' },
        party_size: { type: 'integer' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: '24-hour HH:MM' },
        name: { type: 'string' },
        business_name: { type: 'string' },
      },
      required: ['to', 'party_size', 'date', 'time', 'name'],
    },
  },
};

export const STAY_SILENT_TOOL = {
  type: 'function',
  function: {
    name: 'stay_silent',
    description:
      'Say nothing this turn and keep listening. Use it when the right move is silence: the person is thinking, or a pause would let them finish. Call it with no text.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
};
