/**
 * Named call recipes.
 *
 * An API that only accepts a raw objective makes every new caller write the
 * same six requests. These are the six: each one fills in the objective, the
 * questions worth asking and the stop rule, so a caller can send a number and a
 * name and get the answer a person would have rung up for.
 *
 * A recipe is a starting point, never a cage: anything the caller passes wins.
 */

export const RECIPES = {
  opening_hours: {
    name: 'opening_hours',
    description: 'Ask when a business is open, including today and any holiday exception.',
    objective: 'ask_question',
    details: { question: 'What are your opening hours today and this week, and are there any exceptions?' },
    must_ask: ['Today’s opening and closing time', 'Weekend hours', 'Any holiday or Ramadan exceptions'],
    stopWhen: 'the hours are clear, or they say they cannot give them',
  },
  price_quote: {
    name: 'price_quote',
    description: 'Ask what something costs, and what the price does and does not include.',
    objective: 'ask_question',
    details: { question: 'How much does it cost, and what is included in that price?' },
    must_ask: ['The price', 'What is included', 'Any extra fee or deposit'],
    stopWhen: 'a price and what it covers are clear, or they refuse to quote',
  },
  book_slot: {
    name: 'book_slot',
    description: 'Book an appointment or a table for a given day and time.',
    objective: 'book_table',
    must_ask: ['The confirmed time', 'The name it is under', 'A confirmation reference if they have one'],
    stopWhen: 'the slot is confirmed, refused, or an alternative is offered',
  },
  cancel_booking: {
    name: 'cancel_booking',
    description: 'Cancel an existing booking and ask whether anything is owed.',
    objective: 'ask_question',
    details: { question: 'I need to cancel a booking. Can you cancel it, and is there any charge?' },
    must_ask: ['Whether the booking is cancelled', 'Any cancellation fee', 'A cancellation reference'],
    stopWhen: 'the cancellation is confirmed or refused',
  },
  chase_delivery: {
    name: 'chase_delivery',
    description: 'Ask where an order is and when it will arrive.',
    objective: 'ask_question',
    details: { question: 'Where is my order and when will it arrive?' },
    must_ask: ['The current status', 'The expected delivery time', 'A tracking reference'],
    stopWhen: 'a status and a time are given, or they cannot say',
  },
  availability: {
    name: 'availability',
    description: 'Ask whether a business can do something on a particular day, without booking it.',
    objective: 'ask_question',
    details: { question: 'Can you do this on the day I need?' },
    must_ask: ['Whether the day works', 'The earliest alternative if not'],
    stopWhen: 'they answer yes or no, with an alternative if there is one',
  },
};

export function listRecipes() {
  return Object.values(RECIPES).map(({ name, description, objective, stopWhen }) => ({ name, description, objective, stop_when: stopWhen }));
}

export function getRecipe(name) {
  return RECIPES[String(name ?? '').trim().toLowerCase()] ?? null;
}

/**
 * Fill a request from a recipe. Anything the caller sent wins; the recipe only
 * fills what is missing.
 */
export function applyRecipe(body = {}) {
  const recipe = getRecipe(body.recipe);
  if (body.recipe != null && !recipe) {
    return { ok: false, errors: [`Unknown recipe "${body.recipe}". Available: ${Object.keys(RECIPES).join(', ')}.`] };
  }
  if (!recipe) return { ok: true, body, recipe: null };

  const details = { ...(recipe.details ?? {}), ...(body.details ?? {}) };
  const merged = {
    ...body,
    objective: body.objective ?? recipe.objective,
    details,
    must_ask: Array.isArray(body.must_ask) && body.must_ask.length ? body.must_ask : recipe.must_ask ?? [],
    stop_when: body.stop_when ?? recipe.stopWhen,
  };
  return { ok: true, body: merged, recipe };
}
