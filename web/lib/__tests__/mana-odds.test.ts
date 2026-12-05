import assert from "node:assert/strict";
import test from "node:test";
import { castable, landDrop, manaOdds, type ManaCardIn } from "../mana-odds";
import type { StatLine } from "../deck-stats";

const close = (a: number, b: number, eps = 0.005) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const card = (type_line: string, mana_cost: string | null, cmc: number | null): ManaCardIn => ({ type_line, mana_cost, cmc, price: null });
function deck(rows: [string, number, ManaCardIn][]) {
  const lines: StatLine[] = rows.map(([name, qty]) => ({ key: name.toLowerCase(), name, board: "main", qty }));
  const cards = new Map(rows.map(([name, , c]) => [name.toLowerCase(), c]));
  return { lines, cards };
}
const mountain = card("Basic Land — Mountain", null, 0);
const forest = card("Basic Land — Forest", null, 0);

test("landDrop: 22 lands in 60, the figures the mockup quotes", () => {
  // On the play by turn t: 6 + t cards.
  close(landDrop(60, 22, 7, 1), 0.97);
  close(landDrop(60, 22, 8, 2), 0.87);
  close(landDrop(60, 22, 9, 3), 0.72);
  close(landDrop(60, 22, 10, 4), 0.54);
  assert.equal(landDrop(60, 0, 7, 1), 0);
  assert.equal(landDrop(60, 22, 7, 0), 1);
});

test("castable: with every land making the colour it is the land drop; a colour off fewer lands is less", () => {
  const all = [{ makes: "R", qty: 22 }];
  close(castable(60, all, 9, 3, { R: 3 }), landDrop(60, 22, 9, 3), 1e-9);
  const split = [
    { makes: "R", qty: 11 },
    { makes: "G", qty: 11 },
  ];
  const rr = castable(60, split, 8, 2, { R: 2 });
  // Two lands by turn 2, both red, from 11 red of 22: well under the plain drop.
  assert.ok(rr < landDrop(60, 22, 8, 2) - 0.3, String(rr));
  // A dual counts for both colours.
  close(castable(60, [{ makes: "RG", qty: 22 }], 8, 2, { R: 1, G: 1 }), landDrop(60, 22, 8, 2), 1e-9);
  // Colourless: only the lands count.
  close(castable(60, split, 9, 3, {}), landDrop(60, 22, 9, 3), 1e-9);
});

test("castable: the counts add up as a brute-force sum over one colour", () => {
  // P(>=2 lands, >=1 red) in 8 from 60 with 8 red, 12 other lands: sum over r red, o other.
  let want = 0;
  const C = (n: number, k: number) => {
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return k < 0 || k > n ? 0 : r;
  };
  for (let r = 1; r <= 8; r++) for (let o = 0; o <= 8 - r; o++) if (r + o >= 2) want += (C(8, r) * C(12, o) * C(40, 8 - r - o)) / C(60, 8);
  close(castable(60, [{ makes: "R", qty: 8 }, { makes: "", qty: 12 }], 8, 2, { R: 1 }), want, 1e-9);
});

test("manaOdds: mono-red tags every spell but warns on none; drops, opening seven and curve", () => {
  const { lines, cards } = deck([
    ["Mountain", 22, mountain],
    ["Lightning Bolt", 4, card("Instant", "{R}", 1)],
    ["Ball Lightning", 4, card("Creature — Elemental", "{R}{R}{R}", 3)],
    ["Fireblast", 30, card("Instant", "{4}{R}{R}", 6)],
  ]);
  const m = manaOdds(lines, cards, false)!;
  assert.equal(m.lands, 22);
  assert.deepEqual(
    m.drops.map((d) => Math.round(d.p * 100)),
    [97, 87, 72, 54],
  );
  close(m.opening.few, 0.19, 0.01);
  close(m.opening.keep, 0.8, 0.01);
  close(m.opening.few + m.opening.keep + m.opening.many, 1, 1e-9);
  assert.deepEqual(
    m.curve.map((c) => [c.mv, c.cards, Math.round(c.p * 100), c.hardest]),
    [
      [1, 4, 97, null],
      [3, 4, 72, null],
    ],
  );
  // Every spell has its figure; none is held back by its colours; Fireblast (an alternative cost) is skipped when asked.
  assert.deepEqual(
    [...m.tags.values()].map((t) => [t.key, t.text, t.warn, t.moreText]),
    [
      ["lightning bolt", "R on T1 · 97% play / 98% draw", false, ""],
      ["ball lightning", "RRR on T3 · 72% play / 80% draw", false, ""],
      // Under 70% on the play: the next two turns too, each on the play and on the draw.
      ["fireblast", "RR on T6 · 23% play / 31% draw", false, "by T7 31% play / 40% draw · T8 40% / 49%"],
    ],
  );
  assert.equal(manaOdds(lines, cards, false, new Set(["Fireblast"]))!.tags.has("fireblast"), false);
  assert.equal(m.colours.length, 1);
  assert.equal(m.colours[0].verdict, "enough");
  assert.equal(m.colours[0].most, 3);
  // On the draw, one more card each turn.
  const d = manaOdds(lines, cards, true)!;
  assert.deepEqual(
    d.drops.map((x) => Math.round(x.p * 100)),
    [98, 92, 80, 64],
  );
});

test("manaOdds: a splash colour's double cost is tagged and called short", () => {
  const { lines, cards } = deck([
    ["Mountain", 18, mountain],
    ["Forest", 4, forest],
    ["Lightning Bolt", 4, card("Instant", "{R}", 1)],
    ["Albino Troll", 4, card("Creature — Troll", "{1}{G}{G}", 3)],
    ["Fireblast", 30, card("Instant", "{4}{R}{R}", 6)],
  ]);
  const m = manaOdds(lines, cards, false)!;
  const tag = m.tags.get("albino troll")!;
  assert.match(tag.text, /^GG on T3 · \d+% play \/ \d+% draw$/);
  assert.ok(tag.p < 0.2, String(tag.p));
  assert.equal(tag.warn, true);
  // Both turn orders, the draw (one card more) above the play.
  assert.ok(tag.draw > tag.p);
  // Low: the next two turns, each above the one before; the draw sees the next turn's cards on the play.
  assert.deepEqual(
    tag.more!.map((m) => m.turn),
    [4, 5],
  );
  for (const m of tag.more!) assert.ok(m.draw > m.play);
  assert.ok(tag.p < tag.more![0].play && tag.more![0].play < tag.more![1].play);
  close(tag.draw, tag.more![0].play, 1e-12);
  assert.match(tag.moreText, /^by T4 \d+% play \/ \d+% draw · T5 \d+% \/ \d+%$/);
  // The toggle changes neither line.
  const d = manaOdds(lines, cards, true)!.tags.get("albino troll")!;
  assert.deepEqual([d.text, d.moreText], [tag.text, tag.moreText]);
  assert.equal(m.tags.get("lightning bolt")!.warn, false);
  assert.equal(m.curve.find((c) => c.mv === 3)!.hardest!.name, "Albino Troll");
  const g = m.colours.find((c) => c.colour === "G")!;
  assert.equal(g.sources, 4);
  assert.equal(g.verdict, "short");
  assert.equal(m.colours.find((c) => c.colour === "R")!.verdict, "enough");
});

test("manaOdds: a colourless cost reads the turn alone, never a warning", () => {
  const { lines, cards } = deck([
    ["Mountain", 22, mountain],
    ["Cursed Scroll", 4, card("Artifact", "{1}", 1)],
    ["Grey Ogre", 34, card("Creature — Ogre", "{2}", 2)],
  ]);
  const m = manaOdds(lines, cards, false)!;
  const t = m.tags.get("cursed scroll")!;
  assert.deepEqual([t.text, t.warn], ["T1 · 97% play / 98% draw", false]);
  close(t.p, m.drops[0].p, 1e-9);
});

test("manaOdds: null without a main deck; sideboard and zero lines left out", () => {
  assert.equal(manaOdds([], new Map(), false), null);
  const lines: StatLine[] = [
    { key: "a", name: "A", board: "side", qty: 4 },
    { key: "b", name: "B", board: "main", qty: 0 },
  ];
  assert.equal(manaOdds(lines, new Map(), false), null);
});
