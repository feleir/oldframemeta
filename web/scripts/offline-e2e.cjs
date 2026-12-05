// End-to-end test of the table view and offline decks (app/table, app/offline, public/sw.js), in Chromium,
// against a production build (the service worker is registered only there):
//
//   npm run build && DATABASE_URL=… PORT=3208 npm start
//   node scripts/offline-e2e.cjs http://localhost:3208 [screenshot dir]
//
// What it covers, in order:
//   1. a deck page has Table view and Jump to list; the table view shows large names, bold copies, groups, the
//      sideboard, totals and no prices; Copy as text; the screen-on toggle (on, or refused/unsupported shown plainly);
//      without the Wake Lock API the toggle is disabled and the page still works;
//   2. the builder saves a deck (in this browser) and offers Table view for it, as My decks does;
//   3. the worker has the table view and offline pages; an RSC fetch of a kept deck page gets the RSC payload, not HTML;
//      a deck page kept in EUR opens in USD (online) once USD was chosen on another page, and the page told the
//      worker the choice (kept for browsers without cookieStore); background fetches never change the choice: with
//      the currency cookie on USD, the table view (card types asked with cur=eur) and Budget with a collection (one
//      prices request for every row) leave it on USD; Budget's numbers follow a currency change;
//   4. offline: the saved deck opens in table view (grouped), a visited deck page comes from the cache, an unvisited
//      one gets the offline page listing the saved deck, whose link opens it;
//   5. no /api/* answer is in any cache;
//   6. phones: iPhone 13 (no deviceScaleFactor), the table view's screenshot, no horizontal scroll.
const { chromium, devices } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const SW = require("../public/sw-rules.js");

const BASE = (process.argv[2] || "http://localhost:3208").replace(/\/$/, "");
const SHOTS = process.argv[3] || path.join(process.cwd(), "table-view-shots");
const SAVED_NAME = "E2E table deck";

let failures = 0;
const check = (ok, what, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
};

/** Deck pages with a card list, from the home page's links. */
async function deckIds(page) {
  await page.goto(`${BASE}/`);
  const ids = await page.$$eval('a[href^="/decks/"]', (as) => [...new Set(as.map((a) => a.getAttribute("href").match(/^\/decks\/(\d+)$/)?.[1]).filter(Boolean))]);
  const out = [];
  for (const id of ids) {
    const html = await (await page.request.get(`${BASE}/decks/${id}`)).text();
    if (html.includes('href="/table#')) out.push(id);
    if (out.length === 4) break;
  }
  return out;
}

const cacheKeys = (page) =>
  page.evaluate(async () => {
    const out = {};
    for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname + new URL(r.url).search);
    return out;
  });

async function waitFor(fn, ms = 10000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** The text of the page's main content (not the header's price switch). */
const mainText = (page) => page.evaluate(() => (document.querySelector("main") || document.body).innerText);
const cookieOf = async (context, name) => (await context.cookies(BASE)).find((c) => c.name === name)?.value ?? null;

/** The table view's checks: big text, bold copies, groups, sideboard, totals, no prices. */
async function checkTable(page, label, { side = true } = {}) {
  await page.waitForSelector("#table-view .tv-row", { timeout: 15000 });
  const t = await page.evaluate(() => {
    const view = document.getElementById("table-view");
    const row = view.querySelector(".tv-row");
    const name = getComputedStyle(row.querySelector("span"));
    const qty = getComputedStyle(row.querySelector("b"));
    return {
      text: view.innerText,
      nameSize: parseFloat(name.fontSize),
      qtyWeight: Number(qty.fontWeight),
      groups: [...view.querySelectorAll("h3 > span:first-child")].map((s) => s.textContent),
      header: getComputedStyle(document.querySelector("body > header")).display,
      scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  check(t.nameSize >= 20, `${label}: card names at least 20px`, `${t.nameSize}px`);
  check(t.qtyWeight >= 700, `${label}: copies bold`, String(t.qtyWeight));
  check(!/[€$£]\s?\d|\d\s?[€$]/.test(t.text), `${label}: no prices`);
  check(/\d+ main deck · \d+ sideboard/.test(t.text), `${label}: totals`);
  check(t.groups.length >= 2 && t.groups.includes("Lands"), `${label}: grouped by type`, t.groups.join(", "));
  if (side) check(t.groups.includes("Sideboard"), `${label}: sideboard`);
  check(t.header === "none", `${label}: site header hidden`);
  check(t.scroll <= 0, `${label}: no horizontal scroll`, `${t.scroll}px`);
  return t;
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const ids = await deckIds(page);
  check(ids.length >= 3, "deck pages with lists found", ids.join(", "));
  const [first, visited, unvisited, builderDeck] = ids;

  // 1. Deck page → table view (the first page load registers the worker).
  await page.goto(`${BASE}/decks/${first}`);
  const sw = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => !!r.active));
  check(sw, "service worker registered and active (production build)");
  const top = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Table view");
    const jump = [...document.querySelectorAll("a")].find((a) => a.textContent.trim().startsWith("Jump to list"));
    const ledger = document.querySelector(".ledger");
    return {
      btnTop: btn ? btn.getBoundingClientRect().top + window.scrollY : null,
      jumpHref: jump?.getAttribute("href") ?? null,
      jumpAbove: !!(jump && ledger && jump.getBoundingClientRect().top < ledger.getBoundingClientRect().top),
      target: !!document.getElementById("card-list"),
    };
  });
  check(top.btnTop !== null && top.btnTop < 600, "deck page: Table view button near the top", `${top.btnTop}px`);
  check(top.jumpHref === "#card-list" && top.jumpAbove && top.target, "deck page: Jump to list above the stat tiles");
  await page.click("text=Table view");
  await page.waitForURL(/\/table#/);
  await checkTable(page, "deck page's table view");
  const wake = await page.getAttribute("[data-wake]", "data-wake");
  const wakeNote = (await page.$("[data-wake-note]")) ? await page.textContent("[data-wake-note]") : "";
  check(["on", "refused"].includes(wake), "wake lock: taken, or refused and said so", `${wake}${wakeNote ? `: ${wakeNote}` : ""}`);
  if (wake === "on") {
    await page.uncheck("[data-wake]");
    check((await page.getAttribute("[data-wake]", "data-wake")) === "off", "wake lock: released when turned off");
    await page.check("[data-wake]");
  }
  await page.click("text=Copy as text");
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
  check(/^\d+ \S/.test(clip) && clip.includes("\nSideboard\n"), "Copy as text: the list with its sideboard");
  await page.click("text=Back");
  await page.waitForURL(new RegExp(`/decks/${first}$`));
  check(true, "Back returns to the deck page");

  // Without the Wake Lock API (Firefox before 126, older Safari): the toggle is disabled, the page still works.
  const bare = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await bare.addInitScript(() => {
    delete Object.getPrototypeOf(navigator).wakeLock;
  });
  const bp = await bare.newPage();
  const bareErrors = [];
  bp.on("pageerror", (e) => bareErrors.push(e.message));
  await bp.goto(page.url().replace(/\/decks\/\d+$/, "") + `/decks/${first}`);
  await bp.goto(`${BASE}${await bp.getAttribute("a.btn-primary[href^='/table#']", "href")}`);
  await bp.waitForSelector("#table-view .tv-row");
  check((await bp.getAttribute("[data-wake]", "data-wake")) === "unsupported" && (await bp.isDisabled("[data-wake]")), "no Wake Lock API: toggle disabled, said so");
  check(bareErrors.length === 0, "no Wake Lock API: no page errors", bareErrors.join("; "));
  await bare.close();

  // 2. The builder saves a deck in this browser; Table view for it.
  await page.goto(`${BASE}/build?deck=${builderDeck}`);
  await page.waitForSelector("button:has-text('Save deck')");
  await page.click("button:has-text('Save deck')");
  await page.getByLabel("Name", { exact: true }).fill(SAVED_NAME);
  await page.click("form:has(label:text-is('Name')) button.btn-primary");
  const saved = await waitFor(() => page.evaluate((n) => JSON.parse(localStorage.getItem("build:saved") || "[]").find((d) => d.name === n) ?? null, SAVED_NAME));
  check(!!saved, "builder: deck saved in this browser");
  const builderTable = await page.getAttribute("a:has-text('Table view')", "href");
  check(!!builderTable && builderTable.startsWith("/table#name="), "builder: Table view for the current list");
  await page.click("summary:has-text('My decks')");
  const myDecksLink = await page.getAttribute(`a[aria-label="Table view of ${SAVED_NAME}"]`, "href");
  check(!!myDecksLink, "My decks: Table view for the saved deck");
  const groupsKnown = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("table:groups") || "{}")).length);
  check(groupsKnown > 5, "builder: card types remembered for the table view", String(groupsKnown));

  // 3. The worker's caches: the shell, a visited deck page; RSC requests answered with RSC.
  await page.goto(`${BASE}/decks/${visited}`);
  const kept = await waitFor(async () => {
    const k = await cacheKeys(page);
    const all = Object.values(k).flat();
    return all.includes(`/decks/${visited}`) && all.includes("/table") && all.includes("/offline") ? k : null;
  });
  check(!!kept, "cached: /table, /offline and the visited deck page");
  const rsc = await page.evaluate(async (id) => {
    const r = await fetch(`/decks/${id}`, { headers: { RSC: "1" } });
    return r.headers.get("content-type") || "";
  }, visited);
  check(!rsc.includes("text/html"), "an RSC fetch of a kept deck page is not answered with HTML", rsc);

  // 3b. The choices a kept deck page was made under: EUR, then USD chosen on another page, then the deck again.
  await page.goto(`${BASE}/?cur=eur`);
  await page.goto(`${BASE}/decks/${visited}`);
  const inEur = await mainText(page);
  check(/€\d/.test(inEur) && !/\$\d/.test(inEur), "deck page in EUR");
  const keptMode = (id) =>
    page.evaluate(
      async ([name, id]) => (await (await caches.open(name)).match(`/decks/${id}`))?.headers.get("x-ofm-mode") ?? null,
      [SW.CACHES.pages, id],
    );
  check((await waitFor(async () => ((await keptMode(visited)) === "premodern.eur." ? true : null))) === true, "kept under the EUR choice", String(await keptMode(visited)));
  await page.goto(`${BASE}/?cur=usd`); // the choice, made on another page
  await page.goto(`${BASE}/decks/${visited}`);
  const inUsd = await mainText(page);
  check(/\$\d/.test(inUsd) && !/€\d/.test(inUsd), "the deck page kept in EUR opens in USD after USD was chosen elsewhere");
  const told = await waitFor(() => page.evaluate(async (key) => (await caches.match(key).then((r) => r && r.json())) ?? null, SW.CHOICES_KEY));
  check(told?.currency === "usd", "the page told the worker the choice (kept across restarts)", JSON.stringify(told));
  check((await waitFor(async () => ((await keptMode(visited)) === "premodern.usd." ? true : null))) === true, "the copy is now the USD one");

  // Background fetches never change the choice (proxy.ts sets no cookie on /api/*).
  const fresh = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await fresh.addCookies([{ name: "currency", value: "usd", url: BASE }]);
  const fp = await fresh.newPage();
  const typesAsked = fp.waitForResponse((r) => r.url().includes("/api/build/cards"), { timeout: 15000 }).catch(() => null);
  await fp.goto(`${BASE}${myDecksLink}`);
  const typesRes = await typesAsked;
  check(!!typesRes && new URL(typesRes.url()).searchParams.get("cur") === "eur", "table view: card types asked (cur=eur)", typesRes ? typesRes.url().slice(0, 80) : "none");
  if (typesRes) await typesRes.finished();
  check((await cookieOf(fresh, "currency")) === "usd", "table view: the currency cookie still USD", String(await cookieOf(fresh, "currency")));
  const pricesAsked = [];
  fp.on("request", (r) => r.url().includes("/api/archetype-prices") && pricesAsked.push(r.url()));
  await fp.evaluate(() => localStorage.setItem("your-cards:collection", "4 Lightning Bolt\n4 Swords to Plowshares\n4 Brainstorm\n20 Mountain"));
  await fp.goto(`${BASE}/budget?budget=any`);
  await fp.waitForSelector("[data-finish]", { timeout: 20000 }).catch(() => null);
  const rows = await fp.$$eval("[data-finish]", (xs) => xs.length);
  const budgetRows = await fp.$$eval("li:has(> span > a.font-serif[href^='/archetypes/'])", (xs) => xs.length);
  check(rows > 0 && rows === budgetRows, "Budget: every row has its number or says no estimate", `${rows} of ${budgetRows}`);
  check(pricesAsked.length >= 1 && pricesAsked.length <= 2, "Budget: one prices request for all rows", `${pricesAsked.length} for ${budgetRows} rows`);
  check(pricesAsked.every((u) => new URL(u).searchParams.get("cur") === "usd"), "Budget: prices asked in the page's currency (USD)");
  check((await cookieOf(fresh, "currency")) === "usd", "Budget: the currency cookie still USD", String(await cookieOf(fresh, "currency")));
  const usdFinish = await fp.$$eval("[data-finish]:not([data-no-estimate])", (xs) => xs.map((x) => x.textContent).join(" "));
  check(/\$\d/.test(usdFinish) && !/€\d/.test(usdFinish), "Budget: more to finish in USD");
  // The Prices switch is a page navigation: it keeps the choice, and the numbers follow (none left from USD).
  await fp.locator("select[name=cur]:visible").first().selectOption("eur");
  await fp.waitForURL(/cur=eur/);
  await fp.waitForSelector("[data-finish]", { timeout: 20000 }).catch(() => null);
  const eurFinish = await fp.$$eval("[data-finish]:not([data-no-estimate])", (xs) => xs.map((x) => x.textContent).join(" "));
  check(/€\d/.test(eurFinish) && !/\$\d/.test(eurFinish), "Budget: after the switch to EUR, more to finish in EUR only");
  check((await cookieOf(fresh, "currency")) === "eur", "the Prices switch keeps the choice (cookie EUR)");
  await fresh.close();

  // 4. Offline.
  await context.setOffline(true);
  await page.goto(`${BASE}${myDecksLink}`);
  const offT = await checkTable(page, "offline: saved deck in table view");
  check(offT.text.includes(SAVED_NAME), "offline: the saved deck's name");
  await page.goto(`${BASE}/decks/${visited}`);
  const h1 = await page.textContent("h1").catch(() => "");
  check(!!h1 && !/offline/i.test(h1) && (await page.$('a[href^="/table#"]')) !== null, "offline: the visited deck page from the cache", h1.trim());
  const offRsc = await page.evaluate(async (id) => {
    try {
      const r = await fetch(`/decks/${id}`, { headers: { RSC: "1" } });
      return r.headers.get("content-type") || "";
    } catch {
      return "network error";
    }
  }, visited);
  check(offRsc === "network error", "offline: an RSC fetch is never answered with the cached HTML", offRsc);
  await page.goto(`${BASE}/decks/${unvisited}`);
  const off = await page.textContent("h1").catch(() => "");
  check(/You.re offline: your saved decks/.test(off || ""), "offline: the fallback page for an unvisited deck page", off);
  const link = await page.$(`a:has-text("${SAVED_NAME}")`);
  check(!!link, "offline page: lists the saved deck");
  if (link) {
    await link.click();
    await page.waitForURL(/\/table#/);
    await checkTable(page, "offline page → table view");
  }
  await context.setOffline(false);

  // 5. Nothing from the API in any cache.
  const keys = await cacheKeys(page);
  const bad = Object.values(keys)
    .flat()
    .filter((p) => /^\/api\/|_rsc=/i.test(p));
  check(bad.length === 0, "no /api/* or RSC answer cached", bad.join(", "));
  console.log(
    "caches:",
    Object.entries(keys)
      .map(([n, k]) => `${n} ${k.length}`)
      .join(", "),
  );

  // 6. Phones: iPhone 13, no deviceScaleFactor.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- deviceScaleFactor left out on purpose
  const { deviceScaleFactor, ...iphone } = devices["iPhone 13"];
  const phone = await browser.newContext({ ...iphone, colorScheme: "light" });
  const pp = await phone.newPage();
  await pp.goto(`${BASE}/decks/${first}`);
  const phoneTop = await pp.evaluate(() => [...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Table view")?.getBoundingClientRect().top ?? null);
  check(phoneTop !== null && phoneTop < 844, "phone: Table view button in the first screen", `${phoneTop}px`);
  await pp.screenshot({ path: path.join(SHOTS, "deck-page-phone.png") });
  await pp.goto(`${BASE}${await pp.getAttribute("a.btn-primary[href^='/table#']", "href")}`);
  await checkTable(pp, "phone table view");
  await pp.screenshot({ path: path.join(SHOTS, "table-phone.png") });
  await pp.screenshot({ path: path.join(SHOTS, "table-phone-full.png"), fullPage: true });
  const dark = await browser.newContext({ ...iphone, colorScheme: "dark" });
  const dp = await dark.newPage();
  await dp.goto(pp.url());
  await dp.waitForSelector("#table-view .tv-row");
  await dp.screenshot({ path: path.join(SHOTS, "table-phone-dark.png") });
  await page.goto(pp.url());
  await page.waitForSelector("#table-view .tv-row");
  await page.screenshot({ path: path.join(SHOTS, "table-desktop.png") });
  await phone.close();
  await dark.close();

  check(errors.length === 0, "no page errors", errors.join("; "));
  await browser.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
