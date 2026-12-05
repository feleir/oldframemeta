// Remembered-preferences check (Playwright): node scripts/prefs-test.cjs http://localhost:3000
const { chromium } = require("playwright");

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const q = (page) => new URL(page.url()).searchParams;
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

(async () => {
  const browser = await chromium.launch();
  for (const width of [1280, 390]) {
    console.log(`-- ${width}px`);
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage(); // a context: the check opens a second tab
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const settle = () => page.waitForLoadState("networkidle");

    await page.goto(`${BASE}/`);
    await settle();
    const def = q(page);
    check(!def.has("from"), "first visit: no saved range, default URL");
    if (width < 768) await page.locator("details.md\\:hidden > summary").first().click();
    await page.locator('[aria-label="Date range"] a', { hasText: "6M" }).locator("visible=true").first().click();
    await page.waitForURL(/from=/);
    await settle();
    const from6 = q(page).get("from");
    check(!!from6, `chose 6M (from=${from6})`);

    await page.goto(`${BASE}/archetypes`);
    await page.waitForURL(/from=/, { timeout: 10000 }).catch(() => {});
    await settle();
    check(q(page).get("from") === from6, "bare /archetypes restores the 6M range");
    check(await page.getByRole("button", { name: "Reset" }).isVisible(), "Reset link shown");

    await page.goto(`${BASE}/archetypes?from=2026-01&to=2026-02`);
    await settle();
    check(q(page).get("from") === "2026-01", "URL parameters win over saved ones");

    await page.goto(`${BASE}/archetypes/burn`);
    await settle();
    await page.locator('[aria-label="Granularity"] a', { hasText: "Week" }).first().click();
    await page.waitForURL(/gran=week/);
    await settle();
    await page.goto(`${BASE}/archetypes/stiflenought`);
    await page.waitForURL(/gran=week/, { timeout: 10000 }).catch(() => {});
    await settle();
    // The tab last looked at Jan–Feb (the URL above): this tab keeps that range; the saved choice (6M) is for new tabs.
    check(q(page).get("gran") === "week" && q(page).get("from") === "2026-01", "evolution view (week) and the tab's range kept on another archetype");
    {
      const other = await page.context().newPage();
      await other.goto(`${BASE}/archetypes/stiflenought`);
      await other.waitForURL(/from=/, { timeout: 10000 }).catch(() => {});
      await other.waitForLoadState("networkidle");
      check(q(other).get("from") === from6 && q(other).get("gran") === "week", "a new tab opens with the saved choices (6M, week)");
      await other.close();
    }
    await page.locator('[aria-label="Granularity"] a', { hasText: "Month" }).first().click();
    await page.waitForURL((u) => !u.searchParams.has("gran"));
    await settle();
    await page.goto(`${BASE}/archetypes/burn`);
    await settle();
    check(!q(page).has("gran"), "switching back to Month is remembered too");

    // Old School offers Quarter / Year, remembered apart from Premodern's Month / Week.
    await page.goto(`${BASE}/archetypes/the-deck?format=oldschool`);
    await settle();
    const yearLink = page.locator('[aria-label="Granularity"] a', { hasText: "Year" }).first();
    if (await yearLink.count()) {
      check(!q(page).has("gran") && (await page.locator('[aria-label="Granularity"] [aria-current="true"]').first().innerText()) === "Quarter", "Old School evolution defaults to Quarter");
      await yearLink.click();
      await page.waitForURL(/gran=year/);
      await settle();
      await page.goto(`${BASE}/archetypes/robots?format=oldschool`); // a link with its format (a bare one opens in Premodern)
      await page.waitForURL(/gran=year/, { timeout: 10000 }).catch(() => {});
      await settle();
      check(q(page).get("gran") === "year", "Old School Year restored on another Old School archetype");
      await page.goto(`${BASE}/archetypes/burn?format=premodern`);
      await settle();
      check(!q(page).has("gran"), "Premodern keeps its own granularity (Month)");
    } else console.log("skip Old School granularity (no Old School card lists in this database)");

    await page.goto(`${BASE}/trends`);
    await settle();
    await page.locator('[aria-label="Scale"] a', { hasText: "Own scale" }).first().click();
    await page.waitForURL(/scale=own/);
    await settle();
    await page.goto(`${BASE}/trends`);
    await page.waitForURL(/scale=own/, { timeout: 10000 }).catch(() => {});
    check(q(page).get("scale") === "own", "trends scale restored");

    await page.locator('button[aria-label^="Switch to"]').first().click();
    const theme = await page.evaluate(() => localStorage.getItem("theme"));
    check(!!theme, `theme saved (${theme})`);
    await page.getByRole("button", { name: "Reset" }).click();
    await page.waitForLoadState("load");
    await settle();
    const after = await page.evaluate(() => [localStorage.getItem("premodern:prefs"), localStorage.getItem("theme"), document.documentElement.dataset.theme ?? null]);
    check(after.every((x) => x === null), "Reset clears preferences and theme");
    await page.goto(`${BASE}/archetypes`);
    await settle();
    check(!q(page).has("from"), "after Reset: defaults again");
    check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
    await page.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
