/**
 * Money decisions stay with the human.
 *
 * A caller can say how much the agent may commit to ("a deposit under 20
 * euros"). When the person on the phone names a price above that, the agent
 * does not agree, does not haggle and does not guess: it says it will confirm
 * and call back, ends the call, and the result carries what needs approving.
 *
 * A limit that was never set changes nothing: this is not a nanny, it is a
 * ceiling the caller chose.
 */

const CURRENCY_WORDS = {
  dollar: 'USD', dollars: 'USD', usd: 'USD',
  euro: 'EUR', euros: 'EUR', eur: 'EUR',
  pound: 'GBP', pounds: 'GBP', gbp: 'GBP',
  dirham: 'MAD', dirhams: 'MAD', dh: 'MAD', mad: 'MAD',
  'درهم': 'MAD', 'دولار': 'USD', 'يورو': 'EUR',
};

const SYMBOLS = { $: 'USD', '€': 'EUR', '£': 'GBP' };

/** "a 35 dollar deposit", "€20", "150 dh" -> {amount, currency} or null. */
export function findPrice(text) {
  const source = String(text ?? '');
  const withSymbol = /([$€£])\s?(\d+(?:[.,]\d{1,2})?)/.exec(source);
  if (withSymbol) {
    return { amount: Number(withSymbol[2].replace(',', '.')), currency: SYMBOLS[withSymbol[1]], quote: withSymbol[0] };
  }
  const withWord = /(\d+(?:[.,]\d{1,2})?)\s*([a-z€$£ء-ي]{2,10})/i.exec(source);
  if (withWord) {
    const currency = CURRENCY_WORDS[withWord[2].toLowerCase()];
    if (currency) return { amount: Number(withWord[1].replace(',', '.')), currency, quote: withWord[0] };
  }
  return null;
}

/**
 * Does this utterance name a price above what the caller allowed?
 * Currencies are compared as numbers only, and a mismatch is treated as a
 * reason to ask rather than to assume: a wrong currency conversion is exactly
 * the kind of quiet mistake this check exists to prevent.
 */
export function checkCommitment(text, { maxPrice = null } = {}) {
  if (!maxPrice || maxPrice.amount == null) return { blocked: false };
  const price = findPrice(text);
  if (!price) return { blocked: false };
  const overAmount = price.amount > Number(maxPrice.amount);
  const currencyMismatch = maxPrice.currency && price.currency && maxPrice.currency !== price.currency;
  if (!overAmount && !currencyMismatch) return { blocked: false };
  return {
    blocked: true,
    price,
    limit: maxPrice,
    reason: overAmount
      ? `${`${price.amount} ${price.currency ?? ''}`.trim()} is above the ${`${maxPrice.amount} ${maxPrice.currency ?? ''}`.trim()} limit`
      : `the price is in ${price.currency} and the limit is in ${maxPrice.currency}`,
  };
}

/** The line the agent says instead of agreeing. */
export function approvalLine(language = 'en') {
  if (language === 'fr') return 'Je dois confirmer ce montant avec la personne pour qui j’appelle. Je vous rappelle.';
  if (language === 'ar') return 'يجب أن أتأكد من هذا المبلغ مع من أتصل نيابة عنه. سأعاود الاتصال.';
  return 'I need to confirm that amount with the person I am calling for. I will call you back.';
}
