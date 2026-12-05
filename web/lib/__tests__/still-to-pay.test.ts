import assert from "node:assert/strict";
import test from "node:test";
import { packRows, unpackRows } from "../archetype-prices";
import { money } from "../prices";
import { cardNameKey, ownedFor, ownedIndex, stillToPay, type PriceRow } from "../still-to-pay";

const row = (name: string, qty: number, price: number | null, o: Partial<PriceRow> = {}): PriceRow => ({
  key: o.key ?? `id-${name}`,
  name,
  qty,
  price,
  basic: false,
  side: false,
  ...o,
});

const burn: PriceRow[] = [
  row("Lightning Bolt", 4, 1.5),
  row("Fireblast", 4, 8),
  row("Cursed Scroll", 2, 40),
  row("Mountain", 18, 0.1, { basic: true }),
  row("Pyroblast", 3, 2, { side: true }),
];
const price = (rows: PriceRow[]) => rows.reduce((s, r) => s + r.qty * (r.price ?? 0), 0);

test("no cards owned: everything but the basic lands is still to pay", () => {
  const r = stillToPay(burn, ownedFor(ownedIndex({ list: "", owned: [] }), burn));
  assert.equal(r.total, price(burn));
  assert.equal(r.toPay, 4 * 1.5 + 4 * 8 + 2 * 40 + 3 * 2);
  assert.equal(r.ownedWorth, 0); // the 18 Mountains count as owned, but not as worth owning
  assert.equal(Math.round((r.total - r.toPay) * 100) / 100, 1.8);
  assert.equal(r.missing, 13);
});

test("partial ownership: only the copies not owned count", () => {
  const mine = ownedIndex({ list: "4 Lightning Bolt\n2x Fireblast\nCursed Scroll\n", owned: [] });
  const r = stillToPay(burn, ownedFor(mine, burn));
  assert.equal(r.toPay, 2 * 8 + 1 * 40 + 3 * 2);
  assert.equal(r.ownedWorth, 4 * 1.5 + 2 * 8 + 40);
  assert.deepEqual(
    r.lines.map((l) => l.have),
    [4, 2, 1, 18, 0],
  );
  assert.equal(r.missing, 2 + 1 + 3);
});

test("more copies than the list plays cover it, and the same name on several lines adds up", () => {
  const mine = ownedIndex({ list: "3 Fireblast\n3 Fireblast (VIS) 74\n", owned: [] });
  const r = stillToPay(burn, ownedFor(mine, burn));
  assert.equal(r.lines[1].have, 4);
});

test("a card in both boards: the copies owned go to the main deck first, then the sideboard", () => {
  const rows = [row("Pyroblast", 2, 2, { side: true }), row("Pyroblast", 1, 2)];
  const r = stillToPay(rows, ownedFor(ownedIndex({ list: "2 Pyroblast", owned: [] }), rows));
  assert.deepEqual(
    r.lines.map((l) => l.have),
    [1, 1],
  );
  assert.equal(r.toPay, 2);
});

test("basic lands count as owned, by flag or by name (snow-covered too)", () => {
  const rows = [row("Snow-Covered Mountain", 4, 0.5), row("Island", 2, 0.1, { basic: true }), row("Wasteland", 1, 20)];
  const r = stillToPay(rows, ownedFor(ownedIndex({ list: "", owned: [] }), rows));
  assert.equal(r.toPay, 20);
  assert.equal(r.missing, 1);
});

test("an 'I own this' tick covers every copy of that card", () => {
  const r = stillToPay(burn, ownedFor(ownedIndex({ list: "", owned: ["id-Cursed Scroll"] }), burn));
  assert.equal(r.lines[2].have, 2);
  assert.equal(r.toPay, 4 * 1.5 + 4 * 8 + 3 * 2);
});

test("split and two-faced names match written either way, or by their first half", () => {
  assert.equal(cardNameKey("Fire // Ice"), "fire // ice");
  assert.equal(cardNameKey("Fire/Ice"), "fire // ice");
  assert.equal(cardNameKey("FIRE//ICE"), "fire // ice");
  const rows = [row("Fire // Ice", 4, 1), row("Assault // Battery", 2, 0.5)];
  const mine = ownedIndex({ list: "2 Fire/Ice\n1 Assault", owned: [] });
  const r = stillToPay(rows, ownedFor(mine, rows));
  assert.deepEqual(
    r.lines.map((l) => l.have),
    [2, 1],
  );
  assert.equal(r.toPay, 2 * 1 + 1 * 0.5);
});

test("names compare as pasted: case, Æ and curly apostrophes", () => {
  const rows = [row("Æther Vial", 4, 10), row("Gaea's Cradle", 1, 300)];
  const mine = ownedIndex({ list: "4 aether vial\n1 GAEA’S CRADLE", owned: [] });
  assert.equal(stillToPay(rows, ownedFor(mine, rows)).toPay, 0);
});

test("a card without a price counts as free and is counted, so the amount can say ≈", () => {
  const rows = [row("Made Up", 2, null, { key: "raw:Made Up" }), row("Fireblast", 1, 8)];
  const r = stillToPay(rows, ownedFor(ownedIndex({ list: "", owned: [] }), rows));
  assert.equal(r.toPay, 8);
  assert.equal(r.unpriced, 1);
  assert.equal(stillToPay(rows, ownedFor(ownedIndex({ list: "2 Made Up", owned: [] }), rows)).unpriced, 0);
});

test("no collection: an empty index", () => {
  assert.equal(ownedIndex({ list: "", owned: [] }).size, 0);
  assert.equal(ownedIndex({ list: "Deck\n\n// comment", owned: [] }).size, 0);
  assert.equal(ownedIndex({ list: "", owned: ["abc"] }).size, 1);
});

test("both currencies: the rows' prices are the page's, and the amounts format in its currency", () => {
  const eur = [row("Cursed Scroll", 2, 40), row("Fireblast", 4, 8)];
  const usd = [row("Cursed Scroll", 2, 55.25), row("Fireblast", 4, 6.4)];
  const mine = ownedIndex({ list: "1 Cursed Scroll\n4 Fireblast", owned: [] });
  const e = stillToPay(eur, ownedFor(mine, eur));
  const u = stillToPay(usd, ownedFor(mine, usd));
  assert.equal(e.toPay, 40);
  assert.equal(u.toPay, 55.25);
  assert.equal(money(e.toPay, "eur"), "€40");
  assert.equal(money(u.toPay, "usd"), "$55");
  assert.equal(money(u.ownedWorth, "usd"), "$81");
});

test("CE prices: the collection is per card, so one owned copy covers whichever printing the price is for", () => {
  // The same Old School card at its cheapest printing with and without Collectors' Edition counted (lib/queries priceCols).
  const withoutCe = [row("Black Lotus", 1, 20000), row("Lightning Bolt", 4, 30)];
  const withCe = [row("Black Lotus", 1, 1500), row("Lightning Bolt", 4, 4)];
  const mine = ownedIndex({ list: "Black Lotus (CED)\n2 Lightning Bolt [LEB]", owned: [] });
  assert.equal(stillToPay(withoutCe, ownedFor(mine, withoutCe)).toPay, 60);
  assert.equal(stillToPay(withCe, ownedFor(mine, withCe)).toPay, 8);
});

test("packed rows: compact, and back as the same rows; malformed rows dropped", () => {
  const packed = packRows([
    { oracle_id: "o1", name: "Lightning Bolt", board: "main", qty: 4, price: 1.234, type_line: "Instant" },
    { oracle_id: "o2", name: "Mountain", board: "main", qty: 18, price: 0.05, type_line: "Basic Land — Mountain" },
    { oracle_id: null, name: "Made Up", board: "side", qty: 1, price: null, type_line: null },
  ]);
  assert.deepEqual(packed, [
    ["o1", "Lightning Bolt", 4, 1.23, 0],
    ["o2", "Mountain", 18, 0.05, 1],
    ["", "Made Up", 1, null, 2],
  ]);
  assert.deepEqual(unpackRows(JSON.parse(JSON.stringify(packed))), [
    { key: "o1", name: "Lightning Bolt", qty: 4, price: 1.23, basic: false, side: false },
    { key: "o2", name: "Mountain", qty: 18, price: 0.05, basic: true, side: false },
    { key: "raw:Made Up", name: "Made Up", qty: 1, price: null, basic: false, side: true },
  ]);
  assert.deepEqual(unpackRows([["x"], "y", [1, "a", 1, 1, 0], ["k", "a", 1, "1", 0]]), []);
  assert.deepEqual(unpackRows(null), []);
});
