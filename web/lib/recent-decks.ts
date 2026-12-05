// The deck builder's recent decks: the last few distinct decks of this browser, so that loading another deck
// (Start over, "Open in builder", a shared link) never loses the one being edited. Before
// this, the only way back was the browser's Back button, and Undo had nothing to undo.
//
// localStorage "build:recent:<format>" holds up to MAX_RECENT entries, newest first, each a deck as its
// link fragment (lib/builder.ts encodeState) with a label, its counts and when it was last saved:
//
//   const list = rememberDeck("premodern", { id, hash, label: "Burn", main: 58, side: 15, at: Date.now(), edited: true });
//   recentLine(list[0], Date.now())  // "Burn · 58 + 15 · edited just now"
//
// An entry is one deck as it is edited (`id`, chosen by components/build/Builder.tsx when a deck is loaded), so
// edits update it rather than add new ones. When the list is full the oldest deck nobody edited goes first: five
// typical lists looked at in a row don't push out a deck someone worked on. Storage refused (a private window,
// blocked site data): readRecent is empty and saving does nothing, as lib/storage.ts does everywhere.
// Tested in lib/__tests__/recent-decks.test.ts.
import type { GameFormat } from "./formats";
import { readJSON, writeJSON } from "./storage";

export interface RecentDeck {
  id: string; // one deck through its edits
  hash: string; // the deck as a link fragment, without "#"
  label: string; // its archetype, or where it came from ("From Pyrostatic Pillar")
  main: number;
  side: number;
  at: number; // last saved, ms since 1970
  edited: boolean; // changed since it was loaded (else only kept because another deck replaced it)
}

export const MAX_RECENT = 5;
export const recentKey = (f: GameFormat) => `build:recent:${f}`;

const isEntry = (e: unknown): e is RecentDeck => {
  const r = e as RecentDeck;
  return (
    !!r &&
    typeof r.id === "string" &&
    typeof r.hash === "string" &&
    !!r.hash &&
    typeof r.label === "string" &&
    Number.isFinite(r.main) &&
    Number.isFinite(r.side) &&
    Number.isFinite(r.at)
  );
};

/** The saved entries, newest first; anything unreadable is left out. */
export function readRecent(format: GameFormat): RecentDeck[] {
  const v = readJSON<unknown>(recentKey(format), []);
  return Array.isArray(v) ? v.filter(isEntry).map((e) => ({ ...e, edited: !!e.edited })).sort((a, b) => b.at - a.at) : [];
}

/**
 * The list with `entry` in it: in place of the entry with its id, and of any other holding the same deck (one
 * entry per distinct deck), newest first, then cut to MAX_RECENT by dropping the oldest unedited deck first.
 * An unedited entry for a deck already listed keeps the listed one (it says "edited", which is still true).
 */
export function withDeck(list: RecentDeck[], entry: RecentDeck): RecentDeck[] {
  const same = list.find((e) => e.hash === entry.hash && e.id !== entry.id);
  if (same && !entry.edited) return list;
  const next = [entry, ...list.filter((e) => e.id !== entry.id && e.hash !== entry.hash)].sort((a, b) => b.at - a.at);
  while (next.length > MAX_RECENT) {
    const i = next.findLastIndex((e) => !e.edited);
    next.splice(i < 0 ? next.length - 1 : i, 1);
  }
  return next;
}

/** Saves `entry` (withDeck) and returns the new list; the list unchanged in memory when storage refuses. */
export function rememberDeck(format: GameFormat, entry: RecentDeck): RecentDeck[] {
  const next = withDeck(readRecent(format), entry);
  writeJSON(recentKey(format), next);
  return next;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", then the date. */
export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return `on ${new Date(at).toISOString().slice(0, 10)}`;
}

/** One entry in words: "Burn · 58 + 15 · edited 5 min ago" (or "opened …" for a deck that was only looked at). */
export function recentLine(e: RecentDeck, now: number): string {
  return `${e.label} · ${e.main} + ${e.side} · ${e.edited ? "edited" : "opened"} ${ago(e.at, now)}`;
}
