// The deck builder's pure parts (app/build): the deck in the URL, and every check the page shows
// while a list is edited (staples, mana, curve, price, legality, counts), computed in the browser
// from one JSON per archetype and filters (app/api/build/route.ts, built by lib/builder-queries.ts).
// Unit-tested in lib/__tests__/builder.test.ts; colours and curve are lib/mana.ts.
//
// The deck lives in the URL's fragment, not its query: "#arch=burn&from=2026-08&to=2026-10&d=4+Lightning+Bolt~4+Fireblast&s=2+Pyroblast"
// (`d` the main deck, `s` the sideboard, lines joined by "~"; a card name is encodeURIComponent with "+" for spaces
// and !'()* encoded too, since chat apps drop them from a link's end). Links get mangled on the way: apps encode
// "|" and "~" (%7C, %7E), encode the link twice (%25…), write "&" as "&amp;", or end a link at a "|". So nothing
// in a link is a "|" any more (old links put the sideboard after one, and still open), and decodeState undoes the rest.
// Links also get damaged at the end: a "." or ")" pasted after them (stripped: no card name ends in punctuation, "Ach!
// Hans, Run!" ends in %21), or cut short. So every link ends in "&e=1": a link with a deck and no "e" either predates
// it or was cut, and readLink calls it cut when its counts say so (see there). "/build%23arch=…" ("#" encoded by an
// app) reaches the server; proxy.ts sends it back as a fragment (hashInPath).
// A fragment never reaches the server, so a shared deck opens on the plain /build page (which the page
// cache keeps, and which lib/page-cache.ts never sends elsewhere, as it does for filtered URLs opened
// from outside the site) and the browser does the rest.
import { nameKey } from "./card-names";
import { isBasic, isRawKey, rawName, type Board } from "./cards";
import { groupBy } from "./collections";
import type { Currency } from "./currency";
import { FILTER_KEYS, filtersToParams, paramsToFilters, type FilterParams } from "./filters";
import { asFormat, type GameFormat } from "./formats";
import { CORE_SHARE, MIN_LISTS, STAPLE_SHARE, UNUSUAL_SHARE } from "./thresholds";
import { copyGaps } from "./decklist";
import { parsePasted } from "./paste";
import { money, quantile } from "./prices";
import { COLOURS, curve, isLand, needs, sources, type Colour, type ColourNeed } from "./mana";
import type { FieldArch, SwapData } from "./builder-advice";
import type { HoserUse } from "./hate";

/** One line of the deck: copies of a card in a board. `key` is the oracle id, else raw:<name> (lib/cards.ts cardKeyOf). */
export interface Line {
  key: string;
  name: string;
  board: Board;
  qty: number;
}

/** What the builder knows of a card. */
export interface CardData {
  key: string;
  name: string;
  type_line: string | null;
  mana_cost: string | null;
  cmc: number | null;
  price: number | null; // one copy, cheapest printing, in the request's currency
  product_id: number | null; // that printing on the marketplace (lib/currency.ts productUrl)
  image: string | null; // image_normal, for the hover preview
  thumb: string | null; // image_small, for the list's "Show card images"
  legality: string | null; // in the format (Scryfall): legal, restricted, banned, not_legal; null when unknown
}

/** The comparison base: an archetype and the page filters (lib/filters.ts FilterParams; `region` is Filters.country). */
export interface Base extends Partial<FilterParams> {
  arch: string | null; // archetype slug
}

export interface BuildState extends Base {
  format: GameFormat;
  deck: number | null; // the deck the list was copied from (provenance only)
  seed?: string | null; // the card a blank start began from (/build?card=…): its ideas stay on offer (lib/builder-advice.ts)
  lines: { name: string; qty: number; board: Board }[];
}

// --- the deck in the URL ------------------------------------------------------------------------

export const MAX_LINES = 150;
export const MAX_COPIES = 99;

const encName = (n: string) =>
  encodeURIComponent(n.replace(/[~|]/g, ""))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
const decPart = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return "";
  }
};

/** One board's lines as a link value: "4+Lightning+Bolt~1+Fireblast" (lines without copies left out). */
export function encodeLines(lines: { name: string; qty: number; board: Board }[], board: Board = "main"): string {
  return lines
    .filter((l) => l.board === board && l.qty > 0)
    .map((l) => `${l.qty}+${encName(l.name)}`)
    .join("~");
}

/**
 * A link value back to its separators: a value encoded twice over ("%257C") once, then "|" and "~" written as
 * %7C and %7E back to themselves. Safe: no card name holds "%", "~" or "|" (encName strips the last two).
 */
function unmangle(v: string): string {
  let out = v;
  for (let i = 0; i < 3 && /%25[0-9a-f]{2}/i.test(out); i++) out = out.replace(/%25([0-9a-f]{2})/gi, "%$1");
  return out.replace(/%7C/gi, "|").replace(/%7E/gi, "~");
}

/**
 * The main deck's (`d`) and the sideboard's (`s`) link values back to lines; an old link's `d` holds both, the
 * sideboard after a "|". The same card twice in a board adds up, unreadable entries are dropped.
 */
export function decodeLines(d: string, s = ""): { name: string; qty: number; board: Board }[] {
  const out: { name: string; qty: number; board: Board }[] = [];
  const [main = "", oldSide = ""] = unmangle(d).split("|");
  for (const [board, part] of [
    ["main", main],
    ["side", oldSide],
    ["side", unmangle(s)],
  ] as [Board, string][]) {
    for (const entry of part.split("~")) {
      const m = /^(\d{1,3}) (.+)$/.exec(decPart(entry).trim());
      if (!m) continue;
      const qty = Math.min(Number(m[1]), MAX_COPIES);
      const name = m[2].trim().slice(0, 141);
      if (!qty || !name) continue;
      const e = out.find((l) => l.board === board && nameKey(l.name) === nameKey(name));
      if (e) e.qty = Math.min(e.qty + qty, MAX_COPIES);
      else if (out.length < MAX_LINES) out.push({ name, qty, board });
    }
  }
  return out;
}

/** The filters of a base as query parameters (defaults left out), for the data URL and the links. */
export function baseParams(b: Base): [string, string][] {
  return b.arch ? [["arch", b.arch], ...filtersToParams(b)] : filtersToParams(b);
}

/**
 * A catch-all archetype rather than a deck: Rogue, Tribal, Other, Unclassified, "Survival - Other". Their lists have
 * little in common, so the builder does not offer their "typical list" to start from (components/build/StartOver.tsx).
 */
export function isCatchAll(name: string): boolean {
  const n = name.trim();
  return /^(rogue|tribal|others?|unclassified|misc(ellaneous)?)$/i.test(n) || /\s[-–]\s*others?$/i.test(n);
}

/**
 * A pasted deck (MTGO, Arena, Moxfield, plain text: lib/paste.ts) as the builder's lines, at most MAX_LINES lines and
 * MAX_COPIES copies a line, with the lines that read as no card (to say so). Names stay as written: the builder looks
 * them up as cards when it opens the list.
 */
export function pastedLines(text: string): { lines: { name: string; qty: number; board: Board }[]; skipped: string[]; cut: boolean } {
  const p = parsePasted(text, "deck");
  return {
    lines: p.cards.slice(0, MAX_LINES).map((c) => ({ name: c.name, qty: Math.min(c.qty, MAX_COPIES), board: c.board })),
    skipped: p.skipped,
    cut: p.cards.length > MAX_LINES,
  };
}

/**
 * Cards usually cast for an alternative cost (sacrifice Mountains, return an Island, exile a card, pay life…) rather
 * than their mana value: the curve still counts them at it, as every deck site does, and the builder says so.
 */
export const ALT_COST = new Set([
  "Abolish",
  "Bounty of the Hunt",
  "Cave-In",
  "Contagion",
  "Daze",
  "Ensnare",
  "Fireblast",
  "Foil",
  "Force of Will",
  "Gush",
  "Invigorate",
  "Land Grant",
  "Massacre",
  "Misdirection",
  "Mogg Salvage",
  "Pulverize",
  "Pyrokinesis",
  "Reverent Silence",
  "Rushwood Legacy",
  "Scars of the Veteran",
  "Snuff Out",
  "Spinning Darkness",
  "Submerge",
  "Thwart",
  "Unmask",
  "Vine Dryad",
]);

/** The main deck's alternative-cost cards (ALT_COST) with their copies and mana value, most copies first. */
export function altCostCards(lines: Line[], cards: Map<string, CardData>): { name: string; qty: number; cmc: number | null }[] {
  const by = new Map<string, { name: string; qty: number; cmc: number | null }>();
  for (const l of lines) {
    const c = cards.get(l.key);
    const name = c?.name ?? l.name;
    if (l.board !== "main" || !l.qty || !ALT_COST.has(name)) continue;
    const e = by.get(name) ?? { name, qty: 0, cmc: c?.cmc ?? null };
    e.qty += l.qty;
    by.set(name, e);
  }
  return [...by.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

/** "4 Fireblast, 3 Daze": the note under a curve. */
export const altCostText = (alt: { name: string; qty: number }[]) => alt.map((a) => `${a.qty} ${a.name}`).join(", ");

/**
 * The list's key cards for the deck search (/decks?card=…, lib/card-filter.ts): the main deck's non-land cards the
 * site knows, most copies first, then the dearest (signature cards cost more than filler), at most `n`. With the
 * link to the lists playing all of them in their main deck; null without such cards.
 */
export function keyCardsSearch(lines: Line[], cards: Map<string, CardData>, format: GameFormat, n = 3): { names: string[]; href: string } | null {
  const by = new Map<string, { name: string; qty: number; price: number }>();
  for (const l of lines) {
    const c = cards.get(l.key);
    if (l.board !== "main" || !l.qty || isRawKey(l.key) || !c || isLand(c)) continue;
    const e = by.get(l.key) ?? { name: c.name, qty: 0, price: c.price ?? 0 };
    e.qty += l.qty;
    by.set(l.key, e);
  }
  const names = [...by.values()]
    .sort((a, b) => b.qty - a.qty || b.price - a.price || a.name.localeCompare(b.name))
    .slice(0, n)
    .map((x) => x.name);
  if (!names.length) return null;
  const p = new URLSearchParams(names.map((name) => ["card", name]));
  p.set("board", "main");
  if (format === "oldschool") p.set("format", "oldschool");
  return { names, href: `/decks?${p}` };
}

/** The fragment (without "#") for a state. */
export function encodeState(s: BuildState): string {
  const p = new URLSearchParams(baseParams(s));
  if (s.format === "oldschool") p.set("format", "oldschool");
  if (s.deck) p.set("deck", String(s.deck));
  if (s.seed) p.set("seed", s.seed);
  const d = encodeLines(s.lines, "main");
  const side = encodeLines(s.lines, "side");
  const rest = p.toString();
  // `d` whenever there is a deck (empty with only a sideboard): it is what marks a fragment as one. `e=1` last: the link's end came through.
  const deck = d || side ? [`d=${d}`, side ? `s=${side}` : "", "e=1"] : [];
  return [rest, ...deck].filter(Boolean).join("&");
}

/**
 * Junk pasted or typed after a link: punctuation a sentence puts after it, raw or as the browser encodes it in a
 * fragment ("%22" for a quote, "%3E" for ">"…). Never the end of a real value: encName encodes !'()* and no card name
 * ends in punctuation (checked against both formats' cards tables). "%21" is a name's "!", so it is not junk.
 */
const TRAILING_JUNK = /(?:[\s.,;:!?)\]}'"<>`*]|%2[02279]|%3[BCE]|%5D|%60|%7D)+$/i;
const trimEnd = (v: string) => v.replace(TRAILING_JUNK, "");

/** "/build%23arch=…" (or "/build?format=oldschool%23…"): the "#" encoded by an app, so the fragment went to the server. The URL to send it back to, or null. */
export function hashInPath(pathAndQuery: string): string | null {
  const m = /^(\/build(?:\?[^#]*?)?)%23(.*)$/i.exec(pathAndQuery);
  return m ? `${m[1]}#${m[2]}` : null;
}

/** A fragment (with or without "#") back to a state; null when it holds no deck. Undoes what apps do to links (see the top). */
export function decodeState(hash: string): BuildState | null {
  return readLink(hash)?.state ?? null;
}

/**
 * A fragment back to a state, and whether the link looks cut off: null when it holds no deck. A link written since
 * the "e=1" end mark always has it. Without it (an older link, or a cut one), what follows the main deck says it came
 * through whole: then the link is called cut when its sideboard, an `s` value and the link's end, has under 15 cards
 * (an old link's sideboard after a "|" can't be told). With nothing after it, the cut may be in the main deck: under
 * 60 cards, it is called cut. A cut whose counts still add up opens as it is, and so does an older 58-card brew with
 * its 15 (people share decks in progress).
 */
export function readLink(hash: string): { state: BuildState; cut: boolean } | null {
  let raw = trimEnd(hash.replace(/^#/, "").trim().replace(/&amp;/gi, "&"));
  // The whole fragment encoded ("arch%3Dburn%26d%3D…", once or twice): decoded until its keys show.
  for (let i = 0; i < 3 && !/(^|&)d=/.test(raw) && /%(25)*(26|3D)/i.test(raw); i++) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      break;
    }
  }
  raw = trimEnd(raw);
  if (!raw) return null;
  let d: string | null = null;
  let side: string | null = null;
  let end = false;
  const p = new URLSearchParams();
  for (const pair of raw.split("&")) {
    // A lone key=value whose "=" got encoded (the server re-encodes a query holding a %23: proxy.ts).
    const kv = pair.includes("=") ? pair : pair.replace(/%3D/i, "=");
    const i = kv.indexOf("=");
    const k = i < 0 ? kv : kv.slice(0, i);
    const v = i < 0 ? "" : kv.slice(i + 1);
    if (k === "d") d = trimEnd(v);
    else if (k === "s") side = trimEnd(v);
    else if (k === "e") end = true;
    else if ((FILTER_KEYS as readonly string[]).includes(k) || k === "arch" || k === "format" || k === "deck" || k === "seed") p.set(k, decPart(unmangle(v)));
  }
  if (d === null) return null;
  const deck = Number(p.get("deck"));
  const lines = decodeLines(d, side ?? "");
  const copies = (b: Board) => lines.reduce((a, l) => a + (l.board === b ? l.qty : 0), 0);
  return {
    state: {
      arch: p.get("arch")?.slice(0, 80) || null,
      ...paramsToFilters(p),
      format: asFormat(p.get("format")),
      deck: Number.isSafeInteger(deck) && deck > 0 ? deck : null,
      ...(p.get("seed") ? { seed: p.get("seed")!.slice(0, 141) } : {}),
      lines,
    },
    cut: !end && (side !== null ? copies("side") < SIDE_MAX : !unmangle(d).includes("|") && copies("main") < MAIN_SIZE),
  };
}

// --- editing --------------------------------------------------------------------------------------

/**
 * The lines with `delta` copies of a card added to a board (removed when negative). A line at 0 stays for now, so its
 * row keeps its place under a double click; Builder.tsx drops it once the pointer and focus are off the row.
 */
export function addCopies(lines: Line[], card: { key: string; name: string }, board: Board, delta: number): Line[] {
  const i = lines.findIndex((l) => l.key === card.key && l.board === board);
  if (i < 0) return delta > 0 ? [...lines, { key: card.key, name: card.name, board, qty: Math.min(delta, MAX_COPIES) }] : lines;
  return lines.map((l, j) => (j === i ? { ...l, qty: Math.max(0, Math.min(MAX_COPIES, l.qty + delta)) } : l));
}

/**
 * Every copy of a card moved to the other board (added to a line already there). The line it leaves stays at 0, as
 * a removal's does, until Builder.tsx drops it: the rows under it keep their place, so a second click lands where the
 * first did, not on the next card's move button.
 */
export function moveBoard(lines: Line[], key: string, from: Board): Line[] {
  const src = lines.find((l) => l.key === key && l.board === from);
  if (!src || !src.qty) return lines;
  const to: Board = from === "main" ? "side" : "main";
  return addCopies(addCopies(lines, src, from, -src.qty), src, to, src.qty);
}

// --- what the page gets per archetype (app/api/build) ----------------------------------------

/** Lists playing a card in one board and copies over them (lib/decklist.ts Rate carries the name and total too). */
export interface BoardRate {
  key: string;
  lists: number;
  copies: number;
}

/** A spread over the archetype's lists: the middle list and the 10th–90th percentile ("most lists"). */
export interface Dist {
  median: number;
  lo: number;
  hi: number;
}

export interface ArchData {
  slug: string;
  name: string;
  format: GameFormat;
  currency: Currency;
  lists: number; // the archetype's card lists under the filters
  from: string;
  to: string;
  label: string; // the filters in words (lib/filters.ts describeFilters)
  priceNote?: string; // which prices the cards carry, in words (lib/builder-queries.ts priceNote); absent in answers kept from before
  main: BoardRate[];
  side: BoardRate[];
  cards: CardData[]; // every card of main and side
  lands: Dist | null; // lands per main deck
  nonbasic: Dist | null; // non-basic lands per main deck
  sources: Partial<Record<Colour, Dist>>; // coloured sources per main deck (lib/mana.ts sources)
  curve: number[]; // average non-land copies per main deck by mana value (lib/mana.ts curve)
  medianPrice: number | null; // the middle list's price (main + side, cheapest printings)
  typicalId: number | null; // the list closest to the average list (lib/queries.ts typicalList)
  hate: { lists: number; cards: { name: string; lists: number }[] }; // other archetypes' lists with each non-basic land hoser (either board)
  points: Record<string, number> | null; // Old School X-points per card name
  // The next steps (lib/builder-advice.ts):
  rising: string[] | null; // main-deck keys picked up in the last 4 weeks (lib/recent.ts); null where not worked out (Old School, too few lists)
  swaps: SwapData[]; // the dearest main-deck cards and what the lists without them play instead
  field: { decks: number; archetypes: FieldArch[] }; // the most played other archetypes in the range, with their hate tags
  fieldHate: { lists: number; uses: HoserUse[] }; // every hoser of lib/hate.ts in the other archetypes' lists (lib/queries.ts hoserUse)
}

/** A spread of numbers (one per list): median and 10th–90th percentile, rounded. */
export function dist(values: number[]): Dist | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return { median: Math.round(quantile(s, 0.5)!), lo: Math.round(quantile(s, 0.1)!), hi: Math.round(quantile(s, 0.9)!) };
}

/** Per-list land counts, coloured sources and average curve of an archetype's main decks (rows: one per list and card). */
export function listStats(
  rows: { lid: number; key: string; qty: number }[],
  cards: Map<string, { name: string; type_line: string | null; cmc: number | null }>,
): Pick<ArchData, "lands" | "nonbasic" | "sources" | "curve"> {
  const by = groupBy(
    rows,
    (r) => r.lid,
    (r) => ({ ...(cards.get(r.key) ?? { name: rawName(r.key), type_line: null, cmc: null }), qty: r.qty }),
  );
  const lists = [...by.values()];
  const lands = lists.map((l) => l.filter((c) => isLand(c)).reduce((a, c) => a + c.qty, 0));
  const nonbasic = lists.map((l) => l.filter((c) => isLand(c) && !isBasic(c.type_line)).reduce((a, c) => a + c.qty, 0));
  const src = lists.map((l) => sources(l).by);
  const out: Partial<Record<Colour, Dist>> = {};
  for (const col of COLOURS) {
    const d = dist(src.map((s) => s[col]));
    if (d && d.hi > 0) out[col] = d;
  }
  const curves = lists.map((l) => curve(l));
  const avg = [0, 1, 2, 3, 4, 5].map((i) => (curves.length ? curves.reduce((a, c) => a + c[i], 0) / curves.length : 0));
  return { lands: dist(lands), nonbasic: dist(nonbasic), sources: out, curve: avg };
}

// --- checks -----------------------------------------------------------------------------------

// Core cards (CORE_SHARE+) left out show as ghost rows, unusual picks (under UNUSUAL_SHARE) are
// marked, staples (STAPLE_SHARE+) are checked for copies that differ from the usual count; under
// MIN_LISTS lists it is all a hint (lib/thresholds.ts).

export interface Staples {
  total: number; // lists compared with
  thin: boolean; // fewer than MIN_LISTS
  missing: { key: string; name: string; lists: number; usual: number; type_line: string | null }[]; // core cards not in the main deck
  unusual: Set<string>; // main-deck keys in under UNUSUAL_SHARE of the lists
  counts: Map<string, number>; // main-deck key → the usual count, where this list's count differs
}

const sumQty = (ls: { qty: number }[]) => ls.reduce((a, l) => a + l.qty, 0);
const live = (lines: Line[], board: Board) => lines.filter((l) => l.board === board && l.qty > 0);

/** The deck's main deck against the archetype's lists: core cards left out, unusual picks, copies that differ from most lists. */
export function staples(lines: Line[], data: Pick<ArchData, "lists" | "main">, cards: Map<string, CardData>): Staples {
  const total = data.lists;
  const main = live(lines, "main");
  const here = new Set(main.map((l) => l.key));
  const rate = new Map(data.main.map((r) => [r.key, r]));
  const typeOf = (key: string) => cards.get(key)?.type_line ?? null;
  const missing = total
    ? data.main
        .filter((r) => r.lists / total >= CORE_SHARE && !here.has(r.key) && !isBasic(typeOf(r.key)))
        .map((r) => ({
          key: r.key,
          name: cards.get(r.key)?.name ?? rawName(r.key),
          lists: r.lists,
          usual: Math.max(1, Math.round(r.copies / r.lists)),
          type_line: typeOf(r.key),
        }))
        .sort((a, b) => b.lists - a.lists || a.name.localeCompare(b.name))
    : [];
  const unusual = new Set(
    total ? main.filter((l) => !isBasic(typeOf(l.key)) && (rate.get(l.key)?.lists ?? 0) / total < UNUSUAL_SHARE).map((l) => l.key) : [],
  );
  const gaps = copyGaps(
    main.map((l) => ({ key: l.key, name: l.name, qty: l.qty })),
    data.main.map((r) => ({ key: r.key, name: "", lists: r.lists, copies: r.copies, total, type_line: typeOf(r.key) })),
    STAPLE_SHARE,
  );
  return { total, thin: total < MIN_LISTS, missing, unusual, counts: new Map(gaps.map((g) => [g.key, g.usual])) };
}

export interface ManaCheck {
  lands: number;
  nonbasic: number;
  sources: Record<Colour, number>;
  needs: ColourNeed[];
  sideNeeds: ColourNeed[]; // the colours the sideboard's spells ask for (the sources are the main deck's: they are the lands it plays with)
  unknown: string[]; // lands whose colours this check does not know (lib/mana.ts)
  curve: number[];
}

/**
 * The colours spells ask for that the main deck makes no source of, with the copies asking in each board: "no R
 * sources" for Red Elemental Blast in a white-blue sideboard as for a red card in its main deck. Quiet while the main
 * deck has no land (every colour would read missing).
 */
export function colourGaps(m: ManaCheck): { colour: Colour; main: number; side: number }[] {
  if (!m.lands) return [];
  const main = new Map(m.needs.map((n) => [n.colour, n.cards]));
  const side = new Map(m.sideNeeds.map((n) => [n.colour, n.cards]));
  return COLOURS.filter((c) => m.sources[c] === 0 && (main.has(c) || side.has(c))).map((colour) => ({
    colour,
    main: main.get(colour) ?? 0,
    side: side.get(colour) ?? 0,
  }));
}

const withCard = (lines: Line[], cards: Map<string, CardData>) =>
  lines.map((l) => {
    const c = cards.get(l.key);
    return { name: l.name, qty: l.qty, type_line: c?.type_line ?? null, mana_cost: c?.mana_cost ?? null, cmc: c?.cmc ?? null };
  });

/** The main deck's lands, coloured sources, the colours its spells ask for (and the sideboard's), and its curve. */
export function manaCheck(lines: Line[], cards: Map<string, CardData>): ManaCheck {
  const main = withCard(live(lines, "main"), cards);
  const s = sources(main);
  return {
    lands: sumQty(main.filter((c) => isLand(c))),
    nonbasic: sumQty(main.filter((c) => isLand(c) && !isBasic(c.type_line))),
    sources: s.by,
    needs: needs(main),
    sideNeeds: needs(withCard(live(lines, "side"), cards)),
    unknown: s.unknown,
    curve: curve(main),
  };
}

export interface PriceCheck {
  total: number;
  toBuy: number; // copies not ticked "I own this"
  unpriced: number; // cards without a price (counted as 0, so the totals read "≈")
}

/** What the 75 cost at the cheapest printings, and what is still to buy without the cards ticked as owned. */
export function priceCheck(lines: Line[], cards: Map<string, CardData>, owned: Set<string>): PriceCheck {
  let total = 0;
  let toBuy = 0;
  let unpriced = 0;
  for (const l of lines) {
    if (!l.qty) continue;
    const p = cards.get(l.key)?.price ?? null;
    if (p === null) {
      unpriced++;
      continue;
    }
    total += p * l.qty;
    if (!owned.has(l.key)) toBuy += p * l.qty;
  }
  return { total, toBuy, unpriced };
}

export interface Issue {
  key: string;
  name: string;
  text: string;
}

/**
 * Cards the format does not allow as listed: not legal, banned, restricted beyond one copy, more than four copies of a
 * non-basic; and names the site does not know. A name this format's cards lack but the other format's have
 * (`elsewhere`: nameKey → the card's name there, lib/your-cards-queries.ts knownElsewhere: Chain Lightning in
 * Premodern) is not a typo: it is "not legal in" this format, as on Check your cards (lib/your-cards.ts illegalCards);
 * a banned card of the format says "banned in" it. `byRuleSet` (Old School): only the unknown and other-format names,
 * because legality there depends on the rule set and the builder's rule-set check (lib/rulesets.ts deckIssues) answers
 * it; Scryfall's single Old School legality is one variant's and contradicted it (Time Vault restricted; 2 Strip Mine
 * not flagged).
 */
export function legality(
  lines: Line[],
  cards: Map<string, CardData>,
  formatLabel: string,
  byRuleSet = false,
  elsewhere: ReadonlyMap<string, string> = new Map(),
): Issue[] {
  const copies = new Map<string, { name: string; qty: number }>();
  for (const l of lines) if (l.qty) copies.set(l.key, { name: l.name, qty: (copies.get(l.key)?.qty ?? 0) + l.qty });
  const out: Issue[] = [];
  for (const [key, { name, qty }] of copies) {
    const c = cards.get(key);
    if (isRawKey(key) && !c) {
      const there = elsewhere.get(nameKey(name));
      out.push({ key, name: there ?? name, text: there ? `not legal in ${formatLabel}` : "not a card this site knows: check the spelling" });
      continue;
    }
    if (byRuleSet) continue;
    const lg = c?.legality ?? null;
    if (lg === "banned") out.push({ key, name, text: `banned in ${formatLabel}` });
    else if (lg === "not_legal") out.push({ key, name, text: `not legal in ${formatLabel}` });
    else if (lg === "restricted" && qty > 1) out.push({ key, name, text: `restricted in ${formatLabel}: one copy, ${qty} listed` });
    else if (qty > 4 && !isBasic(c?.type_line)) out.push({ key, name, text: `${qty} copies: four at most` });
  }
  return out;
}

export const MAIN_SIZE = 60;
export const SIDE_MAX = 15;

/** Main deck and sideboard copies, with the warnings: under 60 in the main deck, over 15 in the sideboard. */
export function counts(lines: Line[]): { main: number; side: number; warnings: string[] } {
  const main = sumQty(live(lines, "main"));
  const side = sumQty(live(lines, "side"));
  const warnings: string[] = [];
  if (main < MAIN_SIZE) warnings.push(`The main deck has ${main} cards: ${MAIN_SIZE} at least.`);
  if (side > SIDE_MAX) warnings.push(`The sideboard has ${side} cards: ${SIDE_MAX} at most.`);
  return { main, side, warnings };
}

// --- owned cards and the summary bar -----------------------------------------------------------

/**
 * The list's distinct cards (a card in the main deck and the sideboard counts once) and how many of them are ticked
 * "I own this". Why distinct: the tick is per card, so counting rows counted a card in both boards twice.
 */
export function ownedTally(lines: Line[], owned: Set<string>): { owned: number; cards: number } {
  const keys = new Set(lines.filter((l) => l.qty > 0).map((l) => l.key));
  return { owned: [...keys].filter((k) => owned.has(k)).length, cards: keys.size };
}

/**
 * What is still to buy: every card not ticked "I own this", main deck and sideboard added up per card (the shops'
 * lists have no sideboard), in list order. For TCGplayer's mass entry and Cardmarket's Wants text (lib/decklist.ts,
 * lib/currency.ts), which add up by name themselves.
 */
export function stillNeeded(lines: Line[], owned: Set<string>): { name: string; qty: number }[] {
  const out = new Map<string, { name: string; qty: number }>();
  for (const l of lines) {
    if (!l.qty || owned.has(l.key)) continue;
    const had = out.get(l.key);
    out.set(l.key, { name: l.name, qty: (had?.qty ?? 0) + l.qty });
  }
  return [...out.values()];
}

/**
 * Problems: what keeps the list from being legal (the count warnings and the legality issues); in Old School also the
 * card issues under the picked rule set (`rulesIssues`: lib/rulesets.ts deckIssues kinds; its size issues are the count
 * warnings already, so they are not counted twice).
 */
export function problemCount(c: ReturnType<typeof counts>, issues: Issue[], rulesIssues: readonly { kind: string }[] = []): number {
  const ruled = rulesIssues.filter((i) => i.kind !== "main-size" && i.kind !== "side-size").length;
  return c.warnings.length + issues.length + ruled;
}

/** Notes: advice only (core cards the list leaves out), never a reason the list is not legal. */
export const adviceCount = (st: Staples | null): number => (st && !st.thin ? st.missing.length : 0);

export interface BarPart {
  long: string; // "Main 58/60"
  short: string; // the same where space is tight (a 320 px phone): "58/60"
}

export interface BarSummary {
  counts: BarPart[]; // main deck, sideboard
  prices: BarPart[]; // the 75, and what is still to buy once any card is ticked
  mana?: BarPart; // the lands and the chance of a land drop on turn 3 ("22 lands · T3 land 72%"), with a main deck
  status: { kind: "problem" | "note"; text: string } | null; // "1 problem", else "2 notes", else nothing
  label: string; // the whole line for a screen reader, in words
}

/**
 * The line the builder's bar and the checks sheet's header show: "Main 58/60 · Side 15 · €147 · €138 to buy · 1 problem".
 * Problems (the list is not legal) win over notes (advice only), so "1 note" never hides an illegal deck.
 */
export function barSummary(a: {
  counts: ReturnType<typeof counts>;
  problems: number;
  notes: number;
  price: PriceCheck;
  anyOwned: boolean;
  currency: Currency;
  lands?: { lands: number; turn3: number } | null; // lib/mana-odds.ts manaOdds: lands, drops[2].p
}): BarSummary {
  const approx = a.price.unpriced ? "≈" : "";
  const total = `${approx}${money(a.price.total, a.currency)}`;
  const toBuy = `${approx}${money(a.price.toBuy, a.currency)}`;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const status = a.problems
    ? { kind: "problem" as const, text: plural(a.problems, "problem") }
    : a.notes
      ? { kind: "note" as const, text: plural(a.notes, "note") }
      : null;
  const { main, side } = a.counts;
  const label = [
    `main deck ${main} of ${MAIN_SIZE}`,
    `sideboard ${side}`,
    `${total} in all`,
    ...(a.anyOwned ? [`${toBuy} still to buy`] : []),
    ...(a.lands ? [`${a.lands.lands} lands, ${Math.round(a.lands.turn3 * 100)}% to make the turn 3 land drop`] : []),
    ...(status ? [status.text] : []),
  ].join(", ");
  return {
    counts: [
      { long: `Main ${main}/${MAIN_SIZE}`, short: `${main}/${MAIN_SIZE}` },
      { long: `Side ${side}`, short: `SB ${side}` },
    ],
    prices: [{ long: total, short: total }, ...(a.anyOwned ? [{ long: `${toBuy} to buy`, short: `buy ${toBuy}` }] : [])],
    ...(a.lands
      ? { mana: { long: `${a.lands.lands} lands · T3 land ${Math.round(a.lands.turn3 * 100)}%`, short: `${a.lands.lands}L · T3 ${Math.round(a.lands.turn3 * 100)}%` } }
      : {}),
    status,
    label,
  };
}
