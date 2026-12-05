// A pasted card list (a deck, or a collection) read into names and copies. Pure; unit-tested in
// lib/__tests__/paste.test.ts. Used by the Your cards page (app/your-cards), which resolves the
// names to cards (lib/your-cards-queries.ts) and never stores the text: it stays in the visitor's browser.
//
// Reads what MTGO, Cardmarket, Moxfield, Archidekt and most deck tools export:
//   4 Lightning Bolt            4x Lightning Bolt          Lightning Bolt x4
//   4 Lightning Bolt (4ED) 208  1 Wasteland [TMP]          SB: 2 Pyroblast
//   Lightning Bolt              (one copy)
// The sideboard starts after a "Sideboard" line, or after a blank line once the main deck has 40+
// cards (MTGO's export) unless the list comes in sections ("Creatures (24)" …). Headers ("Deck", "Creatures (20)", "// Lands"), comments and empty lines
// are skipped; the same card on several lines adds up.
import { nameKey } from "./card-names";
import type { Board } from "./cards";


export interface PastedCard {
  name: string; // as written, tidied (set codes, collector numbers and foil marks removed)
  qty: number;
  board: Board;
}

export interface Pasted {
  cards: PastedCard[]; // one per name and board, in first-seen order
  skipped: string[]; // lines that read as neither a card nor a header (shown so the visitor can fix them)
}

/** Lines read at most, copies per line at most: a collection export runs to a few thousand lines. */
export const MAX_LINES = 5000;
/** Characters read per line: the longest card name is 141; more is noise, and long lines would make the patterns below slow. */
export const MAX_LINE = 200;
export const MAX_QTY = 999;

const HEADER =
  /^(deck|main ?deck|main|maindeck|commander|companion|creatures?|instants?|sorcer(y|ies)|artifacts?|enchantments?|lands?|planeswalkers?|spells?|other)\b[\s:(\d)]*$/i;
const SIDEBOARD = /^(side ?board|sb)\s*:?\s*(\(\d+\))?$/i;

/** "Lightning Bolt (4ED) 208 *F*" → "Lightning Bolt". */
function tidy(name: string): string {
  return name
    .replace(/\s*\*[^*]*\*\s*$/, "") // *F*, *foil*
    .replace(/\s*[([][A-Za-z0-9]{2,6}[)\]](\s+[A-Za-z0-9-]+)?\s*$/, "") // (4ED) 208, [TMP]
    .replace(/\s+#\S+$/, "") // #208
    .replace(/\s+/g, " ")
    .trim();
}

/** One line: a card and its copies, "sideboard", "header" (skipped), or null (not readable). */
function readLine(raw: string): { name: string; qty: number; side: boolean } | "sideboard" | "header" | null {
  let line = raw.trim();
  if (!line || line.startsWith("//") || line.startsWith("#")) return "header";
  if (SIDEBOARD.test(line)) return "sideboard";
  if (HEADER.test(line)) return "header";
  let side = false;
  const sb = /^sb:\s*/i.exec(line);
  if (sb) {
    side = true;
    line = line.slice(sb[0].length);
  }
  let qty = 1;
  let name = line;
  const lead = /^(\d{1,4})\s*[xX×]?\s+(.+)$/.exec(line);
  const trail = /^(.+?)\s+[xX×]\s*(\d{1,4})$/.exec(line);
  if (lead) {
    qty = Number(lead[1]);
    name = lead[2];
  } else if (trail) {
    name = trail[1];
    qty = Number(trail[2]);
  }
  name = tidy(name);
  // A name has letters; "60 cards" and stray numbers do not count as a card.
  if (!/[a-z]/i.test(name) || qty < 1 || /^\d+\s+cards?$/i.test(line)) return null;
  return { name: name.slice(0, 141), qty: Math.min(qty, MAX_QTY), side };
}

/** Read a pasted list. `kind` "collection" puts every card in "main" (a collection has no sideboard). */
export function parsePasted(text: string, kind: "deck" | "collection" = "deck"): Pasted {
  const by = new Map<string, PastedCard>();
  const skipped: string[] = [];
  let board: Board = "main";
  let mainCopies = 0;
  // Exports in sections ("Creatures (24)", blank line, "Lands (18)") separate groups with blank lines:
  // there only a "Sideboard" line starts the sideboard.
  let sectioned = false;
  for (const line of text.split(/\r?\n/).slice(0, MAX_LINES)) {
    const raw = line.slice(0, MAX_LINE);
    if (!raw.trim()) {
      if (kind === "deck" && !sectioned && mainCopies >= 40) board = "side"; // MTGO: the sideboard follows a blank line
      continue;
    }
    if (HEADER.test(raw.trim())) sectioned = true;
    const r = readLine(raw);
    if (r === "header") continue;
    if (r === "sideboard") {
      if (kind === "deck") board = "side";
      continue;
    }
    if (!r) {
      if (skipped.length < 20) skipped.push(raw.trim().slice(0, 80));
      continue;
    }
    const b: Board = kind === "collection" ? "main" : r.side ? "side" : board;
    const k = `${b}:${nameKey(r.name)}`;
    const e = by.get(k);
    if (e) e.qty = Math.min(e.qty + r.qty, MAX_QTY);
    else by.set(k, { name: r.name, qty: r.qty, board: b });
    if (b === "main") mainCopies += r.qty;
  }
  return { cards: [...by.values()], skipped };
}
