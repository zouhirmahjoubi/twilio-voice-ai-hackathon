/**
 * Three things can answer a business phone number: a person, a menu, or a
 * machine. One prompt that tries to handle all three is mediocre at all three,
 * so the first few seconds decide which sub-plan the call runs.
 *
 * The branch changes three things and nothing else: the instruction the model
 * gets, what the agent does with keypad presses, and when the call stops.
 */

export const BRANCHES = ['human', 'ivr', 'voicemail'];

const IVR_MARKERS = [
  'press one', 'press 1', 'press two', 'press 2', 'for sales', 'for support', 'for reservations',
  'for english', 'for french', 'for arabic', 'main menu', 'welcome to our menu', 'please listen carefully',
  'your call is important', 'dial the extension', 'enter the extension',
  'appuyez sur', 'pour le français', 'tapez', 'menu principal',
  'اضغط', 'للمزيد', 'القائمة الرئيسية', 'الرجاء الاستماع',
];

const VOICEMAIL_MARKERS = [
  'leave a message', 'leave your message', 'after the beep', 'at the tone', 'not available right now',
  'record your message', 'mailbox', 'voicemail',
  'laissez un message', 'après le bip', 'boîte vocale',
  'اترك رسالة', 'بعد الصفير', 'البريد الصوتي',
];

/**
 * Which sub-plan this call is on. `answeredBy` comes from Twilio's answering
 * machine detection; the first thing said decides when AMD is off or wrong.
 */
export function classifyAnswer({ answeredBy = null, firstPrompt = null } = {}) {
  if (String(answeredBy ?? '').startsWith('machine') || answeredBy === 'fax') return 'voicemail';
  const text = String(firstPrompt ?? '').toLowerCase();
  if (!text) return null;
  if (VOICEMAIL_MARKERS.some((marker) => text.includes(marker))) return 'voicemail';
  if (IVR_MARKERS.some((marker) => text.includes(marker))) return 'ivr';
  return 'human';
}

/**
 * The sub-plan. `instruction` goes into the model's history as a system note;
 * `stopWhen` is what the session and the README promise.
 */
export function branchPlan(branch, { language = 'en' } = {}) {
  if (branch === 'ivr') {
    return {
      name: 'ivr',
      instruction:
        'This is an automated menu, not a person. Listen to the whole prompt, then press the digit for reservations or bookings with press_digits. Press one digit at a time and wait. If the menu loops twice, or there is no option that fits, press zero or nothing and report ivr_dead_end. Do not talk over the menu.',
      stopWhen: 'a person answers, the menu loops, or the menu has no useful option',
      maxMenus: 3,
    };
  }
  if (branch === 'voicemail') {
    return {
      name: 'voicemail',
      instruction:
        'This is a voicemail, not a person. Do not leave a booking or a message: say you will call back and stop.',
      stopWhen: 'the greeting is recognised as a voicemail',
      maxMenus: 0,
    };
  }
  return {
    name: 'human',
    instruction: 'A person answered. Talk to them normally, in the language they use.',
    stopWhen: 'the objective is settled, refused, or the line drops',
    maxMenus: 0,
  };
}

/** The line the agent says to a voicemail before hanging up. */
export function voicemailLine(language = 'en') {
  if (language === 'fr') return 'Je suis tombé sur une messagerie. Je rappellerai. Au revoir.';
  if (language === 'ar') return 'وصلت إلى بريد صوتي. سأعاود الاتصال لاحقاً. إلى اللقاء.';
  return 'I reached a voicemail. I will call back another time. Goodbye.';
}
