import assert from "node:assert/strict";
import { test } from "node:test";
import { requestMode, type RequestFacts } from "../request-mode";

const SITE = "https://oldframemeta.com";
const facts = (over: Partial<RequestFacts> & { cookies?: Record<string, string> } = {}): RequestFacts => ({
  host: "oldframemeta.com",
  pathname: "/",
  search: "",
  acceptLanguage: "en-GB,en;q=0.9",
  cookie: (n) => over.cookies?.[n],
  ...over,
});
const mode = (over: Parameters<typeof facts>[0] = {}) => requestMode(facts(over), "oldframemeta.com", SITE);

test("defaults: Premodern, EUR, no cookies, no canonical link", () => {
  assert.deepEqual(mode(), { redirect: null, format: "premodern", currency: "eur", ce: false, setCookies: [], link: null, choices: "premodern.." });
});

test("www and fly.dev hosts redirect with the path and query, except the health check", () => {
  assert.equal(mode({ host: "www.oldframemeta.com", pathname: "/rogue", search: "?size=16" }).redirect, "https://oldframemeta.com/rogue?size=16");
  assert.equal(mode({ host: "oldframemeta.fly.dev", pathname: "/api/health" }).redirect, null);
});

test("?format= wins over the cookie for this request, and never sets it", () => {
  const m = mode({ search: "?format=oldschool", cookies: { fmt: "premodern" } });
  assert.equal(m.format, "oldschool");
  assert.deepEqual(m.setCookies, []);
  assert.equal(mode({ cookies: { fmt: "oldschool" } }).format, "oldschool");
  assert.equal(mode({ search: "?format=nope", cookies: { fmt: "oldschool" } }).format, "oldschool");
  // The old cookie, which any Old School link used to set for a year, no longer decides.
  assert.equal(mode({ pathname: "/archetypes/burn", cookies: { format: "oldschool" } }).format, "premodern");
});

test("a link inside the site keeps the format of the page it comes from (its Referer)", () => {
  const from = (referer: string, over: Parameters<typeof facts>[0] = {}) => mode({ pathname: "/methodology", referer, ...over }).format;
  assert.equal(from("https://oldframemeta.com/archetypes/the-deck?format=oldschool"), "oldschool");
  assert.equal(from("https://oldframemeta.com/?format=premodern", { cookies: { fmt: "oldschool" } }), "premodern");
  assert.equal(from("https://oldframemeta.com/archetypes", { cookies: { fmt: "oldschool" } }), "oldschool"); // no format there: the choice
  assert.equal(from("https://discord.com/x?format=oldschool"), "premodern"); // another site
  assert.equal(from("not a url"), "premodern");
  assert.equal(mode({ search: "?format=premodern", referer: "https://oldframemeta.com/?format=oldschool" }).format, "premodern");
});

test("currency: ?cur=, else the cookie, else Accept-Language", () => {
  assert.equal(mode({ acceptLanguage: "en-US" }).currency, "usd");
  assert.equal(mode({ acceptLanguage: "en-US", cookies: { currency: "eur" } }).currency, "eur");
  const m = mode({ search: "?cur=usd", cookies: { currency: "eur" } });
  assert.equal(m.currency, "usd");
  assert.deepEqual(m.setCookies, [["currency", "usd"]]);
});

test("filtered views name their canonical page, with ?format=oldschool for Old School", () => {
  assert.equal(mode({ pathname: "/archetypes/burn", search: "?from=2026-05" }).link, `<${SITE}/archetypes/burn>; rel="canonical"`);
  assert.equal(mode({ pathname: "/rogue", search: "?format=oldschool" }).link, `<${SITE}/rogue?format=oldschool>; rel="canonical"`);
  assert.equal(mode({ pathname: "/rogue", search: "?size=16", cookies: { fmt: "oldschool" } }).link, `<${SITE}/rogue?format=oldschool>; rel="canonical"`);
  assert.equal(mode({ pathname: "/rogue", search: "?format=premodern", cookies: { fmt: "oldschool" } }).link, `<${SITE}/rogue>; rel="canonical"`);
  // An Old School page at a bare URL (the visitor's choice) names the Old School URL.
  assert.equal(mode({ pathname: "/rogue", cookies: { fmt: "oldschool" } }).link, `<${SITE}/rogue?format=oldschool>; rel="canonical"`);
  assert.equal(mode({ pathname: "/rogue" }).link, null);
  assert.equal(mode({ pathname: "/api/health", search: "?x=1" }).link, null);
});

test("Collectors' Edition: on by default in Old School, never in Premodern; ?ce= sets the cookie", () => {
  assert.equal(mode({ cookies: { fmt: "oldschool" } }).ce, true);
  assert.equal(mode({ cookies: { fmt: "oldschool", ce: "0" } }).ce, false);
  const m = mode({ search: "?ce=0", cookies: { fmt: "oldschool", ce: "1" } });
  assert.equal(m.ce, false);
  assert.deepEqual(m.setCookies, [["ce", "0"]]);
  assert.equal(mode({ search: "?ce=1", cookies: { fmt: "oldschool", ce: "0" } }).ce, true);
  assert.equal(mode({ cookies: { ce: "1" } }).ce, false); // Premodern
});

test("a format without prices in the chosen currency shows its own, and the cookie keeps the choice", () => {
  // Old School has complete USD prices only with Collectors' Edition counted (lib/formats.ts).
  assert.equal(mode({ acceptLanguage: "en-US", cookies: { fmt: "oldschool" } }).currency, "usd");
  assert.equal(mode({ acceptLanguage: "en-US", cookies: { fmt: "oldschool", ce: "0" } }).currency, "eur");
  const m = mode({ search: "?format=oldschool&cur=usd&ce=0" });
  assert.equal(m.currency, "eur");
  assert.deepEqual(m.setCookies, [["currency", "usd"], ["ce", "0"]]);
  assert.equal(mode({ cookies: { fmt: "premodern", currency: "usd" } }).currency, "usd");
});

test("the API never sets the currency or CE cookie: ?cur= / ?ce= decide that answer only", () => {
  // The table view asks card types with cur=eur; Budget asks prices with the shown currency and ce=0|1.
  const m = mode({ pathname: "/api/build/cards", search: "?n=Bolt&format=premodern&cur=eur", cookies: { currency: "usd" } });
  assert.equal(m.currency, "eur");
  assert.deepEqual(m.setCookies, []);
  const b = mode({ pathname: "/api/archetype-prices", search: "?format=oldschool&cur=eur&ce=0", cookies: { currency: "usd", ce: "1" } });
  assert.equal(b.ce, false);
  assert.deepEqual(b.setCookies, []);
  assert.deepEqual(mode({ pathname: "/API/build", search: "?cur=eur" }).setCookies, []);
  // A page still keeps the choice (the CurrencySwitch form submits to the page itself).
  assert.deepEqual(mode({ pathname: "/budget", search: "?cur=eur", cookies: { currency: "usd" } }).setCookies, [["currency", "eur"]]);
  assert.deepEqual(mode({ pathname: "/apiary", search: "?cur=eur" }).setCookies, [["currency", "eur"]]);
});

test("choices: a currency cookie counts only when it names a currency", () => {
  assert.equal(mode({ cookies: { currency: "usd" } }).choices, "premodern.usd.");
  assert.equal(mode({ cookies: { currency: "gbp" } }).choices, "premodern..");
  assert.equal(mode({ search: "?cur=eur", cookies: { currency: "usd" } }).choices, "premodern.eur.");
});
