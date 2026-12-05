// The deck builder's saved decks ("My decks"): decks someone chose to keep, with a name, until they delete them.
// They live in this browser's localStorage only, and the builder says so next to the list and offers an export file
// (and its import) as the way to move or back them up.
//
// Unlike Recent decks (lib/recent-decks.ts, the last few decks kept automatically and pushed out by newer ones),
// nothing here is ever dropped on its own. Both formats share one list ("build:saved"), so one export file holds every deck:
//
//   let list = readSaved();
//   list = upsertDeck(list, { id: newDeckId(), name: "Burn, budget", format: "premodern", hash, main: 60, side: 15, savedAt: now });
//   writeSaved(list);                                   // false: the browser refused (private window, storage full)
//   const file = exportDecks(list, now);                // JSON text for a download
//   const { list: merged, added, skipped } = importDecks(text, list);
//
// A deck is kept as its link fragment (lib/builder.ts encodeState), the same text Copy link shares, so an old saved
// deck opens wherever a link does. Pure except readSaved/writeSaved. Tested in lib/__tests__/saved-decks.test.ts.
import { decodeState } from "./builder";
import type { GameFormat } from "./formats";
import { readJSON, writeJSON } from "./storage";

export interface SavedDeck {
  id: string;
  name: string;
  format: GameFormat;
  hash: string; // the deck as a link fragment, without "#"
  main: number;
  side: number;
  savedAt: number; // last saved, ms since 1970
}

export const SAVED_KEY = "build:saved";
/** Far more than anyone keeps by hand; a cap so a runaway import can't fill the browser's storage (~5 MB). */
export const MAX_SAVED = 200;
export const MAX_NAME = 80;
const FILE_KIND = "oldframemeta-decks";

export const newDeckId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A name as stored: one line, trimmed, at most MAX_NAME characters; `fallback` when empty. */
export function cleanName(name: string, fallback = "Deck"): string {
  // Cut by characters, not UTF-16 units: a cut through an emoji would leave half of it (an unpaired surrogate).
  const n = Array.from(name.replace(/\s+/g, " ").trim()).slice(0, MAX_NAME).join("").trim();
  return n || fallback;
}

/** An entry as stored, or null when anything is missing or the deck doesn't decode (a hand-edited file, an old bug). */
export function validDeck(e: unknown): SavedDeck | null {
  const d = e as SavedDeck;
  if (!d || typeof d.id !== "string" || !d.id || typeof d.hash !== "string" || typeof d.name !== "string") return null;
  if (d.format !== "premodern" && d.format !== "oldschool") return null;
  const st = decodeState(d.hash);
  if (!st || !st.lines.length || st.format !== d.format) return null;
  const count = (b: "main" | "side") => st.lines.reduce((a, l) => a + (l.board === b ? l.qty : 0), 0);
  return {
    id: d.id.slice(0, 40),
    name: cleanName(d.name),
    format: d.format,
    hash: d.hash,
    main: count("main"),
    side: count("side"),
    savedAt: Number.isFinite(d.savedAt) ? d.savedAt : 0,
  };
}

/** Newest first, then by name. */
const order = (a: SavedDeck, b: SavedDeck) => b.savedAt - a.savedAt || a.name.localeCompare(b.name);

/** Every saved deck in this browser, newest first; unreadable entries left out, [] when storage is refused. */
export function readSaved(): SavedDeck[] {
  const v = readJSON<unknown>(SAVED_KEY, []);
  return Array.isArray(v) ? v.flatMap((e) => validDeck(e) ?? []).sort(order) : [];
}

/** Stores the list (at most `max` decks, default MAX_SAVED); false when the browser refused it (nothing was saved). */
export function writeSaved(list: SavedDeck[], max = MAX_SAVED): boolean {
  return writeJSON(SAVED_KEY, list.slice(0, max));
}

/** The list with `deck` in it: in place of the entry with its id, else added; newest first. */
export function upsertDeck(list: SavedDeck[], deck: SavedDeck, max = MAX_SAVED): SavedDeck[] {
  const d = { ...deck, name: cleanName(deck.name) };
  return [d, ...list.filter((e) => e.id !== d.id)].sort(order).slice(0, max);
}

/** The list with deck `id` renamed. A real change bumps savedAt (`now`, never earlier than the last one). */
export function renameDeck(list: SavedDeck[], id: string, name: string, now = Date.now()): SavedDeck[] {
  let changed = false;
  const out = list.map((e) => {
    if (e.id !== id) return e;
    const n = cleanName(name, e.name);
    if (n === e.name) return e;
    changed = true;
    return { ...e, name: n, savedAt: Math.max(now, e.savedAt + 1) };
  });
  return changed ? out.sort(order) : list;
}

export function deleteDeck(list: SavedDeck[], id: string): SavedDeck[] {
  return list.filter((e) => e.id !== id);
}

/** A name not used yet by a deck of the format: "Burn", else "Burn (2)", "Burn (3)"… */
export function freeName(list: SavedDeck[], format: GameFormat, base: string): string {
  const b = cleanName(base);
  const taken = new Set(list.filter((e) => e.format === format).map((e) => e.name.toLowerCase()));
  if (!taken.has(b.toLowerCase())) return b;
  for (let i = 2; ; i++) if (!taken.has(`${b} (${i})`.toLowerCase())) return `${b} (${i})`;
}

/** The export file: JSON with a kind and version, so an import can tell it from any other file. */
export function exportDecks(list: SavedDeck[], now: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, exported: new Date(now).toISOString(), decks: list, ...extra }, null, 1);
}

/**
 * An export file merged into the list: decks not here are added; a deck whose id is here already is kept as it
 * is here (the newer save wins, so importing an old backup never undoes later edits), as is one holding the very
 * same deck under any id. `error` when the text is not an export file of this site.
 */
export function importDecks(text: string, list: SavedDeck[], max = MAX_SAVED): { list: SavedDeck[]; added: number; skipped: number; error?: string } {
  let data: { kind?: unknown; decks?: unknown };
  try {
    data = JSON.parse(text);
  } catch {
    return { list, added: 0, skipped: 0, error: "This file isn't a decks file from this site (it isn't JSON)." };
  }
  if (!data || data.kind !== FILE_KIND || !Array.isArray(data.decks)) {
    return { list, added: 0, skipped: 0, error: "This file isn't a decks file from this site." };
  }
  let next = list;
  let added = 0;
  let skipped = 0;
  for (const raw of data.decks) {
    const d = validDeck(raw);
    if (!d) {
      skipped++;
      continue;
    }
    const here = next.find((e) => e.id === d.id || (e.hash === d.hash && e.format === d.format));
    if (here && here.savedAt >= d.savedAt) {
      skipped++;
      continue;
    }
    if (next.length >= max && !here) {
      skipped++;
      continue;
    }
    next = upsertDeck(here ? next.filter((e) => e.id !== here.id) : next, here ? { ...d, id: here.id } : d, max);
    if (!here) added++;
  }
  return { list: next, added, skipped };
}
