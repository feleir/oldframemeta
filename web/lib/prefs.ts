// Remembered filters and view options (components/PrefsScope.tsx keeps the storage; this is the pure logic, tested in
// lib/__tests__/prefs.test.ts). Two layers per group of URL parameters:
// - the visitor's choice (localStorage, every tab, kept): saved when they change a control, so a page opened later
//   without the parameters (a typed URL, a new visit) opens with them;
// - what this tab is looking at (sessionStorage): the group's parameters of the last page that had them, so section
//   links (header, menu, breadcrumbs, a deck's way back) carry the filters on, shared links' filters included.
// The context range is saved as "the last N months" when it ends at the latest month, so it moves forward with new data.
import { FILTER_KEYS } from "./filters";
import type { GameFormat } from "./formats";

export type Group = Record<string, string>;

/** The filter bar's parameters (lib/filters.ts FILTER_KEYS; format and currency travel by cookie). */
export const CONTEXT_KEYS: string[] = [...FILTER_KEYS];

/** The context group of a format: each format has its own months and filters. */
export const contextGroup = (format: GameFormat): string => (format === "oldschool" ? "context-oldschool" : "context");

/** The group's parameters in a query string (empty values dropped). */
export function pickGroup(params: URLSearchParams, keys: string[]): Group {
  const v: Group = {};
  for (const k of keys) {
    const x = params.get(k);
    if (x !== null && x !== "") v[k] = x;
  }
  return v;
}

/** A new state for the group's `keys`; values saved for other keys of the group are kept (a page without the
 *  Region select neither sets nor forgets the region). */
export function mergeGroup(prev: Group | undefined, v: Group, keys: string[]): Group {
  const out: Group = {};
  for (const [k, x] of Object.entries(prev ?? {})) if (!keys.includes(k) && k !== "months") out[k] = x;
  return { ...out, ...v };
}

function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const monthsSpan = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am) + 1;
};

/** For the visitor's saved choice: a range that ends at the latest month becomes `months` (relative). */
export function toSaved(v: Group, last?: string): Group {
  if (!last || v.to !== last || !v.from) return v;
  const { from, to, ...rest } = v;
  return { ...rest, months: String(monthsSpan(from, to)) };
}

/** A saved state as URL parameters for a page with `keys`, data from `first` to `last` month. */
export function fromSaved(saved: Group | undefined, keys: string[], first?: string, last?: string): Group {
  const v: Group = { ...(saved ?? {}) };
  if (v.months) {
    if (last) {
      const from = addMonths(last, -(Number(v.months) - 1));
      v.from = first && from < first ? first : from;
      v.to = last;
    }
    delete v.months;
  }
  for (const k of Object.keys(v)) if (!keys.includes(k)) delete v[k];
  return v;
}

/**
 * `href` with the carried parameters added, unless it already sets one of them (a link that picks its own filters
 * keeps them). The #fragment stays last.
 *   withCarried("/archetypes/burn#results", { from: "2026-08", top8: "1" }) → "/archetypes/burn?from=2026-08&top8=1#results"
 */
export function withCarried(href: string, carry: Group | null | undefined): string {
  if (!carry || !Object.keys(carry).length) return href;
  const hashAt = href.indexOf("#");
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const [path, q = ""] = (hashAt >= 0 ? href.slice(0, hashAt) : href).split("?");
  const p = new URLSearchParams(q);
  if (Object.keys(carry).some((k) => p.has(k))) return href;
  for (const [k, v] of Object.entries(carry)) p.set(k, v);
  return `${path}?${p}${hash}`;
}

/**
 * Whether a click on a link inside a scope is a choice to remember: a link to the same page with other parameters
 * (a segmented control). Links to other pages (a tooltip's "Compare regions") and in-page anchors are not.
 */
export function isChoiceLink(href: string | null, here: { origin: string; pathname: string }): boolean {
  if (!href || href.startsWith("#")) return false;
  try {
    const u = new URL(href, here.origin + here.pathname);
    return u.origin === here.origin && u.pathname === here.pathname && (u.search !== "" || !href.includes("#"));
  } catch {
    return false;
  }
}
