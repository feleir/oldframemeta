// Which marketplace the site's prices come from: Cardmarket in EUR (the default) or TCGplayer in
// USD (TCGplayer market prices as published by Scryfall). `?cur=usd|eur` sets the `currency`
// cookie (proxy.ts), else the cookie decides, else the browser's language: a US region tag
// (en-US, es-US) means USD. The request's currency is read by lib/mode.ts `currentCurrency`;
// this module is pure (shared by the proxy, the pages and the unit tests).
export type Currency = "eur" | "usd";

export const CURRENCIES: { key: Currency; label: string; short: string; marketplace: string }[] = [
  { key: "eur", label: "Cardmarket · EUR", short: "EUR", marketplace: "Cardmarket" },
  { key: "usd", label: "TCGplayer · USD", short: "USD", marketplace: "TCGplayer" },
];

/** Whether `v` names a currency. */
export const isCurrency = (v: unknown): v is Currency => typeof v === "string" && CURRENCIES.some((c) => c.key === v);

/** `v` as a currency, EUR (the default) when it names none. */
export function asCurrency(v: string | null | undefined): Currency {
  return isCurrency(v) ? v : "eur";
}

/** "Cardmarket" / "TCGplayer": the marketplace the prices in `cur` come from. */
export function marketplace(cur: Currency): string {
  return CURRENCIES.find((c) => c.key === cur)?.marketplace ?? "Cardmarket";
}

/**
 * The currency a browser's Accept-Language suggests: USD when any language tag carries the
 * region US (`en-US`, `es-US`, case-insensitive, with or without quality values), else EUR.
 */
export function currencyFromAcceptLanguage(header: string | null | undefined): Currency {
  if (!header) return "eur";
  for (const part of header.split(",")) {
    const tag = part.split(";")[0].trim();
    if (/^[a-z]{2,3}(-[a-z0-9]{2,8})*-us(-|$)/i.test(tag)) return "usd";
  }
  return "eur";
}

/**
 * The card's page on the marketplace: Cardmarket by `idProduct` (cardmarket_id) or TCGplayer by
 * productId (tcgplayer_id); a name search on the marketplace when the id is missing.
 */
export function productUrl(cur: Currency, id: number | null | undefined, name: string): string {
  if (cur === "usd") {
    return id ? `https://www.tcgplayer.com/product/${id}` : `https://www.tcgplayer.com/search/magic/product?q=${encodeURIComponent(name)}`;
  }
  return id
    ? `https://www.cardmarket.com/en/Magic/Products?idProduct=${id}`
    : `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${encodeURIComponent(name)}`;
}

/**
 * Cardmarket's Wants lists, where a list is pasted in (a new Wants list, then "Import"): the deck
 * page's "Buy on Cardmarket" opens it after copying wantsListText. Cardmarket has no link that
 * carries a list, unlike TCGplayer's mass entry.
 */
export const CARDMARKET_WANTS_URL = "https://www.cardmarket.com/en/Magic/Wants";

/**
 * A card list as Cardmarket's Wants import reads it: one "4 Card Name" line per card, main deck and
 * sideboard added up (a wants list has no sideboard), in the list's order.
 */
export function wantsListText(cards: { name: string; qty: number }[]): string {
  const qty = new Map<string, number>();
  for (const c of cards) qty.set(c.name, (qty.get(c.name) ?? 0) + c.qty);
  return [...qty].map(([name, n]) => `${n} ${name}`).join("\n");
}
