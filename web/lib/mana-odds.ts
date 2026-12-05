// The deck builder's Mana tab (components/build/ManaPanel.tsx), the per-card "on curve" tags of the list
// (components/build/DeckList.tsx) and the land figure of the phone bar (lib/builder.ts barSummary): how likely the list
// is to make its land drops and to cast its spells on curve. Pure; tested in lib/__tests__/mana-odds.test.ts.
//
//   const m = manaOdds(lines, cards, onDraw);   m.drops · m.opening · m.curve · m.colours · m.tags
//
// The odds are exact hypergeometric ones (lib/deck-stats.ts), drawing without replacement from the main deck, no
// mulligans and no card draw: by turn t a player has seen 6 + t cards on the play and 7 + t on the draw.
//   - A land drop on turn t: at least t lands among those cards.
//   - A spell on curve: by the turn equal to its mana value, at least that many lands, and for each colour in its cost
//     at least as many lands making that colour as the cost has symbols of it ("{1}{R}{R}" on turn 3: 3 lands, 2 of
//     them red). A land making two colours counts for each, as lib/mana.ts sources counts it, so a cost needing two
//     colours off one dual land reads a little better than it is. Only lands count as sources (mana creatures and
//     artifacts need casting first); a land the mana table does not know makes no colour here.
// The multivariate draw is worked out exactly: the lands are put in groups by which of the spell's colours they make,
// and every way of drawing from the groups is counted.
import type { Board } from "./cards";
import { choose, HAND, hypergeom, landsInHand, seenBy, type StatCard, type StatLine } from "./deck-stats";
import { COLOURS, isLand, pips, produces, type Colour } from "./mana";

export const DROP_TURNS = [1, 2, 3, 4];
/** Mana values the curve section shows; a 5-drop on turn 5 is not what "on curve" is about. */
export const CURVE_MVS = [1, 2, 3, 4];
/** A card's tag in the list turns the warning colour when its colours cost this much against the plain land drop of its turn. */
export const TAG_DRAG = 0.05;
/** The Colours verdicts: the chance to have the colours once the lands are there. */
export const COLOUR_ENOUGH = 0.9;
export const COLOUR_TIGHT = 0.75;

export interface ManaCardIn extends StatCard {
  name?: string;
}

/** A land of the main deck as the odds see it: the colours it makes ("" for none). */
interface LandIn {
  makes: string;
  qty: number;
}

/** P(at least `need` lands in `draws` cards of a `deck` with `lands` lands). */
export function landDrop(deck: number, lands: number, draws: number, need: number): number {
  let p = 0;
  for (let k = need; k <= Math.min(lands, draws); k++) p += hypergeom(deck, lands, draws, k);
  return Math.min(1, p);
}

/**
 * P(at least `need` lands, and at least `want[c]` lands making each colour c, in `draws` cards). The lands are grouped by
 * which of the wanted colours they make; every draw from the groups (and from the spells) is counted.
 */
export function castable(deck: number, lands: LandIn[], draws: number, need: number, want: Partial<Record<Colour, number>>): number {
  const cols = COLOURS.filter((c) => (want[c] ?? 0) > 0);
  const groups = new Map<string, number>();
  let landN = 0;
  for (const l of lands) {
    const sig = cols.filter((c) => l.makes.includes(c)).join("");
    groups.set(sig, (groups.get(sig) ?? 0) + l.qty);
    landN += l.qty;
  }
  const g = [...groups.entries()];
  const rest = deck - landN; // spells
  const n = Math.min(draws, deck);
  const total = choose(deck, n);
  if (!total) return 0;
  let p = 0;
  const pick: number[] = new Array(g.length).fill(0);
  const walk = (i: number, left: number, ways: number) => {
    if (i === g.length) {
      // `left` cards come from the spells.
      if (left > rest) return;
      const drawnLands = n - left;
      if (drawnLands < need) return;
      for (const c of cols) {
        let have = 0;
        g.forEach(([sig], j) => sig.includes(c) && (have += pick[j]));
        if (have < (want[c] ?? 0)) return;
      }
      p += ways * choose(rest, left);
      return;
    }
    const size = g[i][1];
    for (let k = 0; k <= Math.min(size, left); k++) {
      pick[i] = k;
      walk(i + 1, left - k, ways * choose(size, k));
    }
    pick[i] = 0;
  };
  walk(0, n, 1);
  return Math.min(1, p / total);
}

/** "{1}{R}{R}" → "RR"; the coloured symbols of a cost, in WUBRG order ("" for none). */
export const colourText = (want: Partial<Record<Colour, number>>) => COLOURS.map((c) => c.repeat(want[c] ?? 0)).join("");

export interface CurveRow {
  mv: number;
  cards: number; // copies of the main deck's spells of this mana value
  p: number; // their chance on curve, copies weighted
  hardest: { name: string; cost: string; p: number } | null; // the spell least likely on curve, when its colours cost it
}

export interface ColourRow {
  colour: Colour;
  sources: number; // land copies making it
  most: number; // the most symbols of it in one spell's cost
  card: string | null; // that spell
  p: number; // the chance to have the colours for it on its turn, once the lands are there
  verdict: "enough" | "tight" | "short";
}

/**
 * A spell's chance on curve in the list, on the play and on the draw both (the Mana tab's toggle does not change it).
 * The warning colour and the extra turns go by the play, the harder of the two.
 */
export interface CardTag {
  key: string;
  text: string; // "RR on T2 · 61% play / 70% draw"; "T3 · 72% play / 80% draw" for a cost without coloured symbols
  p: number; // on the play
  draw: number; // on the draw
  warn: boolean; // its colours cost it TAG_DRAG or more against the plain land drop of its turn (on the play)
  // Under TAG_LOW on the play: the next TAG_LATER turns, each on the play and on the draw; `moreText` words it:
  // "by T5 71% play / 78% draw · T6 78% / 84%".
  more: { turn: number; play: number; draw: number }[] | null;
  moreText: string;
}

/** Under this chance on curve (on the play), a tag adds the next turns. */
export const TAG_LOW = 0.7;
/** How many turns after its own a low tag looks ahead. */
export const TAG_LATER = 2;

/** The latest turn a tag is worked out for: a 12-drop on turn 12 says nothing useful (and the odds stay cheap). */
export const TAG_MAX_MV = 10;

export interface ManaOdds {
  deck: number;
  lands: number;
  onDraw: boolean;
  drops: { turn: number; p: number }[]; // a land drop on each of turns 1–4
  opening: { few: number; keep: number; many: number }; // 0–1, 2–5, 6–7 lands in the opening 7
  curve: CurveRow[]; // mana values 1–4 the deck has spells of
  colours: ColourRow[]; // colours the spells ask for, WUBRG order
  tags: Map<string, CardTag>; // main-deck key → tag, every spell of mana value 1+ but those cast for an alternative cost
}

/**
 * Everything the Mana tab shows, for the main deck (lines at 0 copies are left out). null without a main deck.
 * `altCost`: names usually cast for an alternative cost (lib/builder.ts ALT_COST), which get no tag: "RR on T6" says
 * nothing about a Fireblast.
 */
export function manaOdds(lines: StatLine[], cards: Map<string, ManaCardIn>, onDraw: boolean, altCost: ReadonlySet<string> = new Set()): ManaOdds | null {
  const main = lines
    .filter((l) => l.board === ("main" as Board) && l.qty > 0)
    .map((l) => {
      const c = cards.get(l.key);
      return { key: l.key, name: l.name, qty: l.qty, type_line: c?.type_line ?? null, mana_cost: c?.mana_cost ?? null, cmc: c?.cmc ?? null };
    });
  const deck = main.reduce((a, l) => a + l.qty, 0);
  if (!deck) return null;
  const landCards = main.filter((c) => isLand(c));
  const lands: LandIn[] = landCards.map((c) => ({ makes: produces(c) ?? "", qty: c.qty }));
  const landN = lands.reduce((a, l) => a + l.qty, 0);
  const drop = (turn: number) => landDrop(deck, landN, seenBy(turn, onDraw), turn);
  const drops = DROP_TURNS.map((turn) => ({ turn, p: drop(turn) }));
  const hand = landsInHand(deck, landN); // 0, 1, 2, 3, 4, 5, 6+
  const opening = { few: hand[0] + hand[1], keep: hand[2] + hand[3] + hand[4] + hand[5], many: hand[6] };

  // Each spell of mana value 1+ with its chance on curve (one figure per distinct cost); the curve section reads 1–4.
  const memo = new Map<string, number>();
  const all = main
    .filter((c) => !isLand(c) && c.cmc !== null && Math.round(c.cmc) >= 1 && Math.round(c.cmc) <= TAG_MAX_MV)
    .map((c) => {
      const mv = Math.round(c.cmc!);
      const want = pips(c.mana_cost);
      const id = `${mv}:${colourText(want)}`;
      if (!memo.has(id)) memo.set(id, castable(deck, lands, seenBy(mv, onDraw), mv, want));
      return { ...c, mv, want, p: memo.get(id)! };
    });
  const spells = all.filter((s) => s.mv <= CURVE_MVS[CURVE_MVS.length - 1]);

  const curve: CurveRow[] = [];
  for (const mv of CURVE_MVS) {
    const at = spells.filter((s) => s.mv === mv);
    const n = at.reduce((a, s) => a + s.qty, 0);
    if (!n) continue;
    const hard = [...at].sort((a, b) => a.p - b.p || a.name.localeCompare(b.name))[0];
    curve.push({
      mv,
      cards: n,
      p: at.reduce((a, s) => a + s.p * s.qty, 0) / n,
      hardest: drop(mv) - hard.p >= TAG_DRAG ? { name: hard.name, cost: colourText(hard.want), p: hard.p } : null,
    });
  }

  // The same cost by another turn or in the other turn order (cast by turn t: the spell's lands among the cards seen by then).
  const at = (mv: number, want: Partial<Record<Colour, number>>, turn: number, draw: boolean) => {
    const id = `${mv}:${colourText(want)}:${turn}:${draw ? "d" : "p"}`;
    if (!memo.has(id)) memo.set(id, castable(deck, lands, seenBy(turn, draw), mv, want));
    return memo.get(id)!;
  };
  const pcOf = (p: number) => `${Math.round(p * 100)}%`;
  const tags = new Map<string, CardTag>();
  const playDrop = (turn: number) => landDrop(deck, landN, seenBy(turn, false), turn);
  const pair = (play: number, draw: number) => `${pcOf(play)} play / ${pcOf(draw)} draw`;
  for (const s of all) {
    if (altCost.has(s.name)) continue;
    const cost = colourText(s.want);
    const play = at(s.mv, s.want, s.mv, false);
    const draw = at(s.mv, s.want, s.mv, true);
    const more =
      play < TAG_LOW
        ? Array.from({ length: TAG_LATER }, (_, i) => s.mv + 1 + i).map((turn) => ({ turn, play: at(s.mv, s.want, turn, false), draw: at(s.mv, s.want, turn, true) }))
        : null;
    tags.set(s.key, {
      key: s.key,
      text: `${cost ? `${cost} on ` : ""}T${s.mv} · ${pair(play, draw)}`,
      p: play,
      draw,
      warn: !!cost && playDrop(s.mv) - play >= TAG_DRAG,
      more,
      moreText: more ? `by ${more.map((m, i) => `T${m.turn} ${i === 0 ? pair(m.play, m.draw) : `${pcOf(m.play)} / ${pcOf(m.draw)}`}`).join(" · ")}` : "",
    });
  }

  // Per colour: the spell asking for the most of it, and how often the colours are there for it once the lands are.
  const colours: ColourRow[] = [];
  for (const colour of COLOURS) {
    const asking = main.filter((c) => !isLand(c) && (pips(c.mana_cost)[colour] ?? 0) > 0);
    if (!asking.length) continue;
    const most = Math.max(...asking.map((c) => pips(c.mana_cost)[colour]!));
    // The cheapest spell with that many symbols is the hardest to have the colours for on time.
    const hard = asking
      .filter((c) => pips(c.mana_cost)[colour] === most)
      .sort((a, b) => (a.cmc ?? 99) - (b.cmc ?? 99) || a.name.localeCompare(b.name))[0];
    const turn = Math.max(most, Math.min(HAND, Math.round(hard.cmc ?? most)));
    const plain = drop(turn);
    const p = plain ? Math.min(1, castable(deck, lands, seenBy(turn, onDraw), turn, { [colour]: most }) / plain) : 0;
    colours.push({
      colour,
      sources: lands.filter((l) => l.makes.includes(colour)).reduce((a, l) => a + l.qty, 0),
      most,
      card: hard.name,
      p,
      verdict: p >= COLOUR_ENOUGH ? "enough" : p >= COLOUR_TIGHT ? "tight" : "short",
    });
  }

  return { deck, lands: landN, onDraw, drops, opening, curve, colours, tags };
}
