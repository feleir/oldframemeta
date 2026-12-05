// The format switch reloads the whole page: the sections listed, switch state and data all follow it.
//   node scripts/format-test.cjs http://localhost:3101
const { chromium } = require("playwright");
const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const fails = [];
  const check = async (tag, fmt) => {
    // Every page is listed in the footer (components/site/nav.ts NAV_GROUPS); only Old School has X-points.
    const nav = await page.$$eval("footer nav[aria-label=Sections] a", (as) => as.map((a) => a.textContent.trim()));
    const active = await page.$eval('[aria-label=Format] [aria-current="true"]', (e) => e.textContent.trim());
    const xpoints = nav.includes("X-points");
    const ok = xpoints === (fmt === "oldschool") && active === (fmt === "oldschool" ? "Old School" : "Premodern");
    if (!ok) fails.push(`${tag}: menu ${nav.join(",")}, switch ${active}`);
    console.log(`${ok ? "ok  " : "FAIL"} ${tag}`);
  };
  await page.goto(`${BASE}/?format=premodern`, { waitUntil: "networkidle" });
  await check("start (Premodern)", "premodern");
  await page.click('[aria-label=Format] a[href*="format=oldschool"]');
  await page.waitForLoadState("networkidle");
  await check("after switching to Old School", "oldschool");
  // The sections are links in the header from 1280 px (components/site/nav.ts NAV_SECTIONS), in the Menu under that.
  const direct = page.locator('header nav[aria-label=Main] a[href^="/archetypes"]:visible');
  if (!(await direct.count())) await page.locator('header button[aria-controls="mobile-menu"]').click();
  await page.locator('header nav[aria-label=Main] a[href^="/archetypes"]:visible').first().click();
  await page.waitForURL("**/archetypes**");
  await check("Old School menu link keeps the format", "oldschool");
  await page.click('[aria-label=Format] a[href*="format=premodern"]');
  await page.waitForLoadState("networkidle");
  await check("back to Premodern", "premodern");
  await browser.close();
  if (fails.length) {
    console.log(fails.join("\n"));
    process.exit(1);
  }
})();
