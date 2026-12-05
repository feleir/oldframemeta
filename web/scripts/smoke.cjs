// Playwright smoke test: every page at 1280, 390 and 320 px, light and dark.
// Checks: HTTP 200, no console errors, no horizontal scroll (320 px is WCAG reflow), and no dead
// internal links (every internal link seen on the visited pages is fetched once); EXPECT adds a
// content check for a URL (a 200 with "Results 0" would hide a broken filter). Then the font-swap
// check: CLS_PAGES at CLS_WIDTHS (default 1280) with every .woff2 response held back 1.5 s, the
// layout shift (sum of PerformanceObserver layout-shift entries) must stay ≤ 0.1.
//
//   node scripts/smoke.cjs http://localhost:3000            (needs `playwright` installed)
// Run it against a server started with PAGE_CACHE=0: with the page cache on, a filtered URL opened
// directly (as here) keeps only the parameters a shared link may keep, a few uncached ones a minute
// (lib/share-links.ts, lib/page-cache.ts, against crawlers), so the content checks below would see
// the unfiltered page. Give it DB_MAX_WAITING=200 too:
// the link check fetches many pages at once, and the load protection (lib/db.ts) turns away queries
// beyond the queue as "database busy" (500), which the check would report as dead links.
//   SMOKE_LINKS=0 node scripts/smoke.cjs https://oldframemeta.com   (skip the link check)
const { chromium } = require("playwright");

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const PAGES = [
  "/",
  "/archetypes",
  "/archetypes?sort=price&group=type",
  "/archetypes/burn",
  "/archetypes/burn?evo=side&gran=week&view=avg",
  "/archetypes/burn?month=2026-09&card=raw:Fireblast&sort=price",
  "/archetypes/unclassified",
  "/rogue",
  "/rogue?size=16&wins=1&maxPrice=200",
  "/trends",
  "/trends?gran=week",
  "/budget",
  "/budget?budget=100",
  "/methodology",
  "/about",
  "/archetypes?card=Fireblast",
  "/rogue?card=Fireblast",
  "/archetypes?card=Sylvan%20Library&card=Rishadan%20Port&not=Mishra%27s%20Factory",
  "/archetypes/burn?card=Price%20of%20Progress&card=Cursed%20Scroll&match=any",
  "/archetypes/burn?card=Price%20of%20Progress&without=1",
  "/regions",
  "/matchups",
  "/matchups?platform=paper&from=2026-06",
  "/cards",
  "/cards?q=bolt",
  "/cards?type=creature&all=1",
  "/cards/lightning-bolt",
  "/cards/price-of-progress?place=any&page=2",
  "/cards/swords-to-plowshares?platform=paper&top8=1",
  "/decks/119",
  "/decks",
  "/decks?card=Survival%20of%20the%20Fittest&card=Squee%2C%20Goblin%20Nabob",
  "/rogue?colors=UR",
  "/guide",
  "/build?arch=burn",
  "/build?deck=119",
  "/table#name=Burn&g=CIL&d=4+Goblin+Guide~4+Lightning+Bolt~16+Mountain&s=2+Pyroblast&e=1",
  "/offline",
  "/compare?d=119&d=120",
  "/events",
  "/events?platform=paper&size=32&region=Spain",
  "/events/1",
  // Old School: ?format= here stands for the format switch (the script sets its cookie), so the pages after it are Old School.
  "/?format=oldschool",
  "/archetypes",
  "/archetypes/the-deck",
  "/archetypes/the-deck?card=Mana%20Drain&evo=side",
  "/archetypes/the-deck?rows=all",
  "/archetypes/the-deck?gran=year&period=2025",
  "/archetypes?card=Black%20Lotus",
  "/cards",
  "/cards/black-lotus?format=oldschool",
  "/cards/mox-sapphire",
  "/rogue",
  "/rogue?card=Black%20Lotus",
  "/trends",
  "/xpoints",
  "/xpoints?board=side",
  "/events?rules=xpoint",
  "/regions",
  "/budget",
  "/?format=premodern",
  // USD: ?cur= sets the currency cookie, so the pages after it are priced in USD until the reset.
  "/budget?cur=usd",
  "/archetypes/burn?cur=usd",
  "/rogue?maxPrice=200",
  "/?cur=eur",
];
// path -> { selector, ok(text), what }: the element's text must satisfy ok().
const EXPECT = {
  "/matchups": {
    selector: "main table",
    ok: (t) => t.includes("mirror") && t.includes("n="),
    what: "the matchup table (cells and mirrors)",
  },
  "/archetypes?card=Sylvan%20Library&card=Rishadan%20Port&not=Mishra%27s%20Factory": {
    selector: "#arch-table thead",
    ok: (t) => t.includes("Plays them"),
    what: "the Plays them column (several cards)",
  },
  "/archetypes/burn?card=Price%20of%20Progress&card=Cursed%20Scroll&match=any": {
    selector: "#results-h",
    ok: (t) => Number(t.replace(/\D/g, "")) > 0,
    what: "Results count > 0 (any of two cards)",
  },
  "/archetypes/burn?card=Price%20of%20Progress&without=1": {
    selector: "#results .meta",
    ok: (t) => t.includes("without Price of Progress"),
    what: "an old 'without' link still filters",
  },
  "/cards/lightning-bolt": { selector: "#results-h", ok: (t) => Number(t.replace(/\D/g, "")) > 0, what: "card page: results with the card > 0" },
  "/cards?q=bolt": { selector: "#found-h + div", ok: (t) => t.includes("Lightning Bolt"), what: "card search finds Lightning Bolt" },
  "/decks/119": { selector: "#list-h ~ div", ok: (t) => /€\d/.test(t), what: "deck page: priced card list" },
  "/cards/black-lotus?format=oldschool": { selector: "#price-h + p + dl", ok: (t) => /€\d/.test(t), what: "Old School card page: Black Lotus has a price" },
  "/archetypes/burn?month=2026-09&card=raw:Fireblast&sort=price": {
    selector: "#results-h",
    ok: (t) => Number(t.replace(/\D/g, "")) > 0,
    what: "Results count > 0 (card filter by name)",
  },
  // Old School card lists (pages after "/?format=oldschool"): card filters, the list over time, X-points per deck.
  "/archetypes/the-deck?card=Mana%20Drain&evo=side": {
    selector: "#results-h",
    ok: (t) => Number(t.replace(/\D/g, "")) > 0,
    what: "Old School Results count > 0 (card filter)",
  },
  "/archetypes/the-deck?gran=year&period=2025": {
    selector: "#results",
    ok: (t) => /Results\s*[1-9]/.test(t) && /\b2025\b/.test(t),
    what: "Old School Results for a year (an evolution cell's period filter)",
  },
  "/archetypes?card=Black%20Lotus": { selector: "#arch-table thead", ok: (t) => t.includes("Plays it"), what: "the Plays it column (Old School card filter)" },
  "/rogue?card=Black%20Lotus": {
    selector: "main",
    ok: (t) => t.includes("card list with Black Lotus") && t.includes("€1,000") && !t.includes("$"),
    what: "Old School card filter, prices in euros with Old School price steps",
  },
  "/archetypes/the-deck": {
    selector: "body",
    // The CE/IE select's "No CE/IE" option ("No CE" with the short labels Old School's header uses).
    ok: (t) => t.includes("Cost to build") && t.includes("No CE"),
    what: "the Old School cost panel and the Collectors' Edition choice",
  },
  "/xpoints": { selector: "main", ok: (t) => /Points spent per card/.test(t) && /card list/.test(t) && !/Points per archetype/.test(t), what: "X-points per card from card lists" },
  "/xpoints?board=side": { selector: "#over-h", ok: (t) => t.includes("Data check"), what: "the over-budget data check" },
  "/budget?cur=usd": { selector: "#fits-h", ok: (t) => t.includes("$"), what: "a $ budget heading (USD prices)" },
  "/rogue?maxPrice=200": {
    selector: '[aria-label="List price, up to"] [aria-current="true"]',
    ok: (t) => t.trim() === "$200",
    what: "the USD cookie kept (the $200 preset selected)",
  },
  "/?cur=eur": { selector: "main", ok: (t) => t.includes("€") && !t.includes("$"), what: "€ costs after the reset to EUR" },
};
const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 640 },
];
// Home layout budget (docs/design/VALIDATION.md B1), checked on every home URL in PAGES: ranked
// archetypes (podium entries and table rows) wholly inside the first screen, and the page height.
const HOME_BUDGET = { 390: { rows: 6, maxHeight: 4 * 844 }, 1280: { rows: 8 } };
const CLS_PAGES = ["/", "/archetypes/burn", "/budget"];
const CLS_WIDTHS = (process.env.SMOKE_CLS_WIDTHS || "1280").split(",").map(Number);
const CLS_MAX = 0.1;
const FONT_DELAY_MS = 1500;
const SCHEMES = (process.env.SMOKE_SCHEMES || "light,dark").split(",");

(async () => {
  const browser = await chromium.launch();
  const failures = [];
  const links = new Set();
  for (const scheme of SCHEMES) {
    for (const vp of VIEWPORTS) {
      let fmt = "premodern";
      const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme });
      for (const path of PAGES) {
        // ?format= stands for the format switch: the context gets its `fmt` cookie (a link alone no longer
        // sets it: lib/request-mode.ts); links found on Old School pages are checked in Old School.
        const asked = new URLSearchParams(path.split("?")[1] ?? "").get("format");
        if (asked) {
          fmt = asked;
          await ctx.addCookies([{ name: "fmt", value: asked, url: BASE }]);
        }
        const page = await ctx.newPage();
        const errors = [];
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        page.on("pageerror", (e) => errors.push(String(e)));
        const t0 = Date.now();
        // A filtered page is opened the way a visitor navigating inside the site opens it (a same-origin
        // navigation, Sec-Fetch-Site: same-origin): from outside, the page cache trims it and rate-limits
        // it (lib/share-links.ts, unit-tested), which would turn these content checks into checks of that.
        const res = await (path.includes("?")
          ? page
              .goto(BASE + "/api/health", { timeout: 60_000 })
              .then(() => Promise.all([page.waitForNavigation({ waitUntil: "networkidle", timeout: 60_000 }), page.evaluate((p) => location.assign(p), path)]))
              .then(([r]) => r)
          : page.goto(BASE + path, { waitUntil: "networkidle", timeout: 60_000 })
        ).catch((e) => ({ status: () => String(e) }));
        const ms = Date.now() - t0;
        const tag = `${scheme} ${vp.width}px ${path}`;
        if (res.status() !== 200) failures.push(`${tag}: HTTP ${res.status()}`);
        // Third-party image hiccups (Scryfall CDN) are not the site's errors.
        const real = errors.filter((e) => !/cards\.scryfall\.io|Failed to load resource/.test(e));
        if (real.length) failures.push(`${tag}: console errors: ${real.slice(0, 3).join(" | ")}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0);
        if (overflow > 1) failures.push(`${tag}: horizontal scroll (${overflow}px)`);
        const want = EXPECT[path];
        if (want) {
          const text = await page.textContent(want.selector, { timeout: 5_000 }).catch(() => "");
          if (!want.ok(text ?? "")) failures.push(`${tag}: expected ${want.what}, got "${(text ?? "").trim()}"`);
        }
        const budget = HOME_BUDGET[vp.width];
        if (budget && /^\/(\?|$)/.test(path)) {
          const m = await page.evaluate((vh) => {
            const shown = (e) => e.getClientRects().length > 0;
            const ranked = [...document.querySelectorAll('ol[aria-label^="Top 3"] > li, section[aria-labelledby="ranked-h"] tbody tr')].filter(shown);
            return { rows: ranked.filter((e) => e.getBoundingClientRect().bottom <= vh).length, height: document.documentElement.scrollHeight };
          }, vp.height);
          if (m.rows < budget.rows) failures.push(`${tag}: ${m.rows} ranked archetypes in the first screen (want ${budget.rows}+)`);
          if (budget.maxHeight && m.height > budget.maxHeight) failures.push(`${tag}: page is ${m.height}px (max ${budget.maxHeight})`);
        }
        for (const href of await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href"))).catch(() => [])) {
          if (!href || !href.startsWith("/") || href.startsWith("//")) continue;
          const link = href.split("#")[0];
          links.add(fmt === "oldschool" && !link.includes("format=") ? `${link}${link.includes("?") ? "&" : "?"}format=oldschool` : link);
        }
        console.log(`${failures.length ? "…" : "ok"} ${tag} ${ms} ms`);
        await page.close();
      }
      await ctx.close();
    }
  }
  // Font swap: hold every web font back, then measure how much the page moves when they arrive.
  for (const width of CLS_WIDTHS) {
    for (const path of CLS_PAGES) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      await ctx.route("**/*.woff2", async (route) => {
        await new Promise((r) => setTimeout(r, FONT_DELAY_MS));
        await route.continue();
      });
      await ctx.addInitScript(() => {
        window.__cls = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
      });
      const page = await ctx.newPage();
      await page.goto(BASE + path, { waitUntil: "load", timeout: 60_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").length);
      const cls = await page.evaluate(() => window.__cls);
      const tag = `CLS ${width}px ${path} (fonts held ${FONT_DELAY_MS} ms, ${fonts} faces loaded)`;
      if (!(cls <= CLS_MAX)) failures.push(`${tag}: ${cls.toFixed(3)} > ${CLS_MAX}`);
      if (!fonts) failures.push(`${tag}: no web font loaded`);
      console.log(`${cls <= CLS_MAX && fonts ? "ok" : "…"} ${tag}: ${cls.toFixed(3)}`);
      await ctx.close();
    }
  }
  await browser.close();

  if (process.env.SMOKE_LINKS !== "0") {
    const list = [...links].filter(Boolean);
    console.log(`checking ${list.length} internal links`);
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const href = list[i++];
        const r = await fetch(BASE + href, { redirect: "follow" }).catch((e) => ({ status: String(e) }));
        if (r.status !== 200) failures.push(`dead link ${href}: ${r.status}`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  if (failures.length) {
    console.error(`\n${failures.length} failure(s):\n` + failures.join("\n"));
    process.exit(1);
  }
  console.log("\nsmoke test passed");
})();
