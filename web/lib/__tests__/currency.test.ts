// Currency choice from the browser's language, and marketplace product links.
import test from "node:test";
import assert from "node:assert/strict";
import { asCurrency, CURRENCIES, currencyFromAcceptLanguage, isCurrency, marketplace, productUrl, wantsListText } from "../currency";

test("isCurrency: the CURRENCIES keys only; asCurrency defaults to EUR", () => {
  for (const c of CURRENCIES) assert.ok(isCurrency(c.key));
  for (const v of ["", "EUR", "gbp", null, undefined, 1]) assert.ok(!isCurrency(v));
  assert.equal(asCurrency("usd"), "usd");
  assert.equal(asCurrency("gbp"), "eur");
  assert.equal(asCurrency(null), "eur");
});

test("currencyFromAcceptLanguage: a US region tag means USD, anything else EUR", () => {
  assert.equal(currencyFromAcceptLanguage("en-US,en;q=0.9"), "usd");
  assert.equal(currencyFromAcceptLanguage("en-GB,en;q=0.9"), "eur");
  assert.equal(currencyFromAcceptLanguage("es-US"), "usd");
  assert.equal(currencyFromAcceptLanguage("en-us;q=0.8,de"), "usd");
  assert.equal(currencyFromAcceptLanguage("de-DE,en-US;q=0.5"), "usd"); // any tag, not only the first
  assert.equal(currencyFromAcceptLanguage("en"), "eur");
  assert.equal(currencyFromAcceptLanguage("zh-Hant-TW"), "eur"); // "us" must be a whole subtag
  assert.equal(currencyFromAcceptLanguage("*"), "eur");
  assert.equal(currencyFromAcceptLanguage(""), "eur");
  assert.equal(currencyFromAcceptLanguage(null), "eur");
  assert.equal(currencyFromAcceptLanguage(undefined), "eur");
});

test("asCurrency and marketplace", () => {
  assert.equal(asCurrency("usd"), "usd");
  assert.equal(asCurrency("eur"), "eur");
  assert.equal(asCurrency("gbp"), "eur");
  assert.equal(asCurrency(null), "eur");
  assert.equal(marketplace("eur"), "Cardmarket");
  assert.equal(marketplace("usd"), "TCGplayer");
});

test("productUrl: the product page by id, a name search without one", () => {
  assert.equal(productUrl("eur", 1234, "Force of Will"), "https://www.cardmarket.com/en/Magic/Products?idProduct=1234");
  assert.equal(productUrl("usd", 5678, "Force of Will"), "https://www.tcgplayer.com/product/5678");
  assert.equal(productUrl("eur", null, "Force of Will"), "https://www.cardmarket.com/en/Magic/Products/Search?searchString=Force%20of%20Will");
  assert.equal(productUrl("usd", undefined, "Force of Will"), "https://www.tcgplayer.com/search/magic/product?q=Force%20of%20Will");
});

test("wantsListText: one line per card, main deck and sideboard added up", () => {
  const cards = [
    { name: "Lightning Bolt", qty: 4 },
    { name: "Fire // Ice", qty: 2 },
    { name: "Pyroblast", qty: 1 },
    { name: "Pyroblast", qty: 2 }, // sideboard copies
  ];
  assert.equal(wantsListText(cards), "4 Lightning Bolt\n2 Fire // Ice\n3 Pyroblast");
  assert.equal(wantsListText([]), "");
});
