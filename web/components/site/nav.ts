// The site's navigation: five sections (NAV_SECTIONS) as plain links in the header and the phone menu, plus Start
// here; a section with several pages shows them as tabs at the top of each of those pages (components/site/
// SectionTabs.tsx). The footer lists every page, grouped by section (NAV_GROUPS). The format's own pages (Budget,
// X-points, Matchups, Regions) as lib/formats.ts says. Links to pages with a filter bar carry the tab's filters
// (components/site/CarryLink.tsx).
//
// Why five (six in Old School, with X-points; Nov 2026 persona review, option 1): the header had grown to 15 links in four dropdowns, with a group of
// one (Cards), a "page" that is a fold of another (My decks) and two pages answering one question (Budget, Your
// cards). Rule from then on: a new page joins an existing section as a tab (or a link inside a page), and becomes
// a section of its own only when it is where many visits start.
// A relative import, so lib/__tests__/nav.test.ts can load it (the test runner has no "@/" alias).
import { FORMAT_PROFILES, type GameFormat } from "../../lib/formats";

export interface NavItem {
  label: string;
  href: string;
  match: string[]; // path prefixes that mark it as current
  hint: string; // one-line description in the phone menu
  carry?: false; // the page has no filter bar: its link carries no filters
}

/** A header section: its landing page (`tabs[0]`), its pages as tabs, and the paths that mark it current. */
export interface NavSection extends NavItem {
  tabs: NavItem[]; // one tab: no tab row
  footer?: NavItem[]; // pages listed under it in the footer only
}

const item = (label: string, href: string, hint: string, extra: Partial<NavItem> = {}): NavItem => ({ label, href, match: [href], hint, ...extra });

export const GUIDE: NavItem = item("Start here", "/guide", "New to the format? How to pick a first deck", { carry: false });

const sections = (f: GameFormat): NavSection[] => {
  const p = FORMAT_PROFILES[f];
  const meta = [
    item("Overview", "/", "What is winning now", { match: ["/"] }),
    item("Over time", "/trends", "How the meta moved"),
    ...(p.matchups ? [item("Matchups", "/matchups", "How the top archetypes fare against each other")] : []),
    ...(p.regions ? [item("Regions", "/regions", "The meta country by country")] : []),
    item("Ban watch", "/bans", "Ban-list changes and what is on top now"),
  ];
  const archetypes = [item("Archetypes", "/archetypes", "Every deck type"), item("Rogue", "/rogue", "Off-meta decks that placed")];
  const cards = [item("Cards", "/cards", "Where a card is played, its price")];
  // Old School's X-points list is a section of its own in the header (the owner's requirement), not a Cards tab.
  const xpoints = item("X-points", "/xpoints", "Where X-point decks spend their 10 points", { carry: false });
  const build = [
    ...(p.budget ? [item("Budget", "/budget", "Decks that win and fit what you spend")] : []),
    item("Deck builder", "/build", "Edit a list and check it against the lists that place"),
  ];
  const section = (label: string, hint: string, tabs: NavItem[], more: string[] = [], footer?: NavItem[]): NavSection => ({
    label,
    href: tabs[0].href,
    hint,
    carry: tabs[0].carry,
    match: [...tabs.flatMap((t) => t.match), ...more],
    tabs,
    footer,
  });
  return [
    section("Meta", "What is winning now, and how it moved", meta, ["/meta"]),
    section("Archetypes", "Every deck type, and the off-meta decks that placed", archetypes, ["/decks", "/compare"], [
      item("Deck search", "/decks", "Find decks that play the cards you name"),
    ]),
    section("Events", "Recent tournaments, their winners and fields", [item("Events", "/events", "Recent tournaments", { carry: false })]),
    section("Cards", "Where a card is played, its price", cards),
    ...(p.xpoints ? [section("X-points", xpoints.hint, [xpoints])] : []),
    // The builder's saved decks are a fold on /build (components/build/MyDecks.tsx): footer only.
    section("Build", "What you can build for your budget, and the deck builder", build, [], [
      item("My decks", "/build#my-decks", "Decks you saved", { carry: false, match: [] }),
    ]),
  ];
};

export const NAV_SECTIONS: Record<GameFormat, NavSection[]> = { premodern: sections("premodern"), oldschool: sections("oldschool") };

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** The footer's lists: each section's pages (its tabs, then the footer-only ones), and Start here with Build's. */
const groups = (f: GameFormat): NavGroup[] =>
  NAV_SECTIONS[f].map((s) => ({ label: s.label, items: [...s.tabs, ...(s.footer ?? []), ...(s === NAV_SECTIONS[f].at(-1) ? [GUIDE] : [])] }));

export const NAV_GROUPS: Record<GameFormat, NavGroup[]> = { premodern: groups("premodern"), oldschool: groups("oldschool") };

/** Every page in the navigation, in footer order (tests). */
export const NAV: Record<GameFormat, NavItem[]> = {
  premodern: NAV_GROUPS.premodern.flatMap((g) => g.items),
  oldschool: NAV_GROUPS.oldschool.flatMap((g) => g.items),
};

export function isCurrent(item: NavItem, pathname: string): boolean {
  return item.match.some((m) => (m === "/" ? pathname === "/" : pathname === m || pathname.startsWith(`${m}/`)));
}

/** The section whose tab row a page shows: the one with a tab at exactly this path (detail pages show none). */
export function tabsFor(format: GameFormat, pathname: string): { section: NavSection; current: NavItem } | null {
  // Not on the home page: its first screen is the ranked table (scripts/smoke.cjs HOME_BUDGET); app/page.tsx links the
  // Meta section's other pages under the table instead.
  if (pathname === "/") return null;
  for (const section of NAV_SECTIONS[format]) {
    const current = section.tabs.find((t) => t.href === pathname);
    if (current && section.tabs.length > 1) return { section, current };
  }
  return null;
}

/** The section root to open when switching format (archetype pages and format-only pages may not exist in the other one). */
export function sectionRoot(pathname: string, target?: GameFormat): string {
  const top = `/${pathname.split("/")[1] ?? ""}`;
  if (top === "/xpoints") return target === "oldschool" ? top : "/";
  if (top === "/regions" || top === "/matchups") return target === "premodern" ? top : "/archetypes";
  // Card, archetype, deck and event detail pages go to their section root: the item may not exist in the other format.
  return top;
}
