// Table view (app/table): a decklist to read at the table, from a link fragment, so it opens for any list without
// the server (and offline, once the service worker has the page: public/sw.js). The fragment is the builder's own
// (lib/builder.ts encodeState) with two optional keys in front, which the builder ignores:
//
//   /table#name=Burn+by+Ana&g=CCIIISLL&arch=burn&d=4+Goblin+Guide~…&s=2+Pyroblast&e=1
//
//   name  the title to show (a saved deck's name, "Burn by Ana" from a deck page)
//   g     the main deck's groups, one letter per main-deck line in link order (GROUP_CODES), so a deck page's link
//         needs no lookup. Without it (the builder, My decks) the groups come from what this browser knows of the
//         cards (rememberGroups: the builder and the table view write it), else from /api/build/cards once.
//
//   tableHash({ name, lines, groups, ... })      the fragment (without "#") for a list
//   readTable(location.hash)                     { state, name, groups } or null
//   tableBoards(state.lines, groupFor)           main deck grouped by type, sideboard, totals
//
// Pure except knownGroups/rememberGroups (localStorage). Tested in lib/__tests__/table-view.test.ts.
import { encodeState, readLink, type BuildState } from "./builder";
import { nameKey } from "./card-names";
import { isBasicName, type Board } from "./cards";
import { deckText, GROUPS, groupOf, type Group } from "./decklist";
import { readJSON, writeJSON } from "./storage";

/** One letter per group (lib/decklist.ts GROUPS), for the `g` key. */
export const GROUP_CODES: Record<Group, string> = {
  Creatures: "C",
  Instants: "I",
  Sorceries: "S",
  Artifacts: "A",
  Enchantments: "E",
  Planeswalkers: "P",
  Lands: "L",
  Other: "O",
};
const BY_CODE = new Map(Object.entries(GROUP_CODES).map(([g, c]) => [c, g as Group]));

/** The name shown when nothing better is known; the group of main-deck cards whose type is not known. */
export const UNSORTED = "Main deck";

type Lines = BuildState["lines"];

/** The lines with the same card twice in a board added up (as decodeLines would), order kept: so `g` lines up. */
function merged(lines: Lines): Lines {
  const out: Lines = [];
  for (const l of lines) {
    const e = out.find((o) => o.board === l.board && nameKey(o.name) === nameKey(l.name));
    if (e) e.qty += l.qty;
    else out.push({ ...l });
  }
  return out;
}

/**
 * The fragment (without "#") for a list. `typeLine(name)` gives a main-deck card's type line when the caller knows
 * it (a deck page): then `g` carries the groups.
 */
export function tableHash(s: BuildState & { name?: string | null }, typeLine?: (name: string) => string | null | undefined): string {
  const lines = merged(s.lines);
  const p = new URLSearchParams();
  if (s.name) p.set("name", s.name.slice(0, 120));
  if (typeLine) {
    const g = lines.filter((l) => l.board === "main" && l.qty > 0).map((l) => GROUP_CODES[groupOf(typeLine(l.name) ?? null)]);
    if (g.length) p.set("g", g.join(""));
  }
  const head = p.toString();
  const rest = encodeState({ ...s, lines });
  return head ? `${head}&${rest}` : rest;
}

/** A saved deck's (or any builder fragment's) table view address. */
export const tableHref = (hash: string, name?: string | null) => `/table#${name ? `${new URLSearchParams({ name: name.slice(0, 120) })}&` : ""}${hash.replace(/^#/, "")}`;

/** A fragment back to a list: the state (lib/builder.ts readLink), the title and the main deck's groups by line. */
export function readTable(hash: string): { state: BuildState; name: string | null; groups: (Group | null)[] } | null {
  const link = readLink(hash);
  if (!link || !link.state.lines.length) return null;
  let name: string | null = null;
  let g = "";
  for (const pair of hash.replace(/^#/, "").split("&")) {
    const i = pair.indexOf("=");
    if (i < 0) continue;
    const k = pair.slice(0, i);
    if (k !== "name" && k !== "g") continue;
    let v = pair.slice(i + 1);
    try {
      v = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      continue;
    }
    if (k === "name") name = v.replace(/\s+/g, " ").trim().slice(0, 120) || null;
    else g = v.replace(/[^A-Z]/g, "");
  }
  const main = link.state.lines.filter((l) => l.board === "main");
  // A `g` that doesn't fit the list (cut, edited by hand) is not used at all: a shifted one would misfile every card.
  const codes = g.length === main.length ? [...g].map((c) => BY_CODE.get(c) ?? null) : [];
  return { state: link.state, name, groups: main.map((_, i) => codes[i] ?? null) };
}

export interface TableRow {
  name: string;
  qty: number;
}
export interface TableGroup {
  group: Group | typeof UNSORTED;
  cards: TableRow[];
  count: number;
}
export interface TableBoards {
  main: TableGroup[];
  side: TableRow[];
  mainCount: number;
  sideCount: number;
  /** Main-deck cards whose type is not known (filed under Other, or all under UNSORTED). */
  unknown: number;
}

const sum = (rows: TableRow[]) => rows.reduce((a, r) => a + r.qty, 0);

/**
 * The main deck grouped by type (GROUPS order, groups without cards left out, card order kept) and the sideboard,
 * with totals. `groupFor(name, i)` is a main-deck card's group, or null when not known: basic lands are Lands
 * anyway; the rest go to Other, or, when no main-deck card's group is known, all into one UNSORTED group.
 */
export function tableBoards(lines: { name: string; qty: number; board: Board }[], groupFor: (name: string, i: number) => Group | null): TableBoards {
  const main = lines.filter((l) => l.board === "main" && l.qty > 0);
  const side = lines.filter((l) => l.board === "side" && l.qty > 0).map(({ name, qty }) => ({ name, qty }));
  const known = main.map((l, i) => groupFor(l.name, i) ?? (isBasicName(l.name) ? "Lands" : null));
  const unknown = known.filter((g) => g === null).length;
  const groups: TableGroup[] =
    main.length && unknown === main.length
      ? [{ group: UNSORTED, cards: main.map(({ name, qty }) => ({ name, qty })), count: sum(main) }]
      : GROUPS.map((group) => {
          const cards = main.filter((_, i) => (known[i] ?? "Other") === group).map(({ name, qty }) => ({ name, qty }));
          return { group, cards, count: sum(cards) };
        }).filter((g) => g.cards.length > 0);
  return { main: groups, side, mainCount: sum(main), sideCount: sum(side), unknown };
}

/** The list as text ("4 Lightning Bolt" lines, then "Sideboard"), as the deck page copies it. */
export const tableText = (lines: { name: string; qty: number; board: Board }[]) =>
  deckText(lines.filter((l) => l.qty > 0).map((l) => ({ ...l, type_line: null, key: l.name, price: null })));

// --- what this browser knows of cards' groups ---------------------------------------------------

export const GROUPS_KEY = "table:groups";
/** Far more names than a few dozen decks hold; the oldest learned go first past it. */
export const MAX_KNOWN = 1500;

/** `known` (nameKey → group letter) with these cards' groups in, newest last, at most `max`; the same object when nothing changed. */
export function mergeGroups(known: Record<string, string>, cards: Iterable<{ name: string; type_line: string | null }>, max = MAX_KNOWN): Record<string, string> {
  let out: Record<string, string> | null = null;
  for (const c of cards) {
    if (!c?.name || !c.type_line) continue;
    const code = GROUP_CODES[groupOf(c.type_line)];
    for (const n of new Set([c.name, c.name.split(" // ")[0]])) {
      const k = nameKey(n);
      if ((out ?? known)[k] === code) continue;
      out ??= { ...known };
      delete out[k];
      out[k] = code;
    }
  }
  if (!out) return known;
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) delete out[k];
  return out;
}

/** The group a name has in `known`, or null. */
export const groupIn = (known: Record<string, string>, name: string): Group | null => BY_CODE.get(known[nameKey(name)] ?? "") ?? null;

/** What this browser knows (nameKey → group letter); {} when storage is refused. */
export function knownGroups(): Record<string, string> {
  const v = readJSON<unknown>(GROUPS_KEY, {});
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
}

/** Adds these cards' groups to what this browser knows (the builder calls it as it learns cards). */
export function rememberGroups(cards: Iterable<{ name: string; type_line: string | null }>): void {
  const known = knownGroups();
  const next = mergeGroups(known, cards);
  if (next !== known) writeJSON(GROUPS_KEY, next);
}
