// "Build it in steps" (the archetype page): an archetype's typical list cut into what to buy first
// and what can wait, with what each step costs and the running total. Pure; unit-tested in
// lib/__tests__/build-order.test.ts.
//
// Steps, by how many of the archetype's lists play each card (main deck unless said):
//   1. Core: in 85%+ of the lists, the deck does not work without them.
//   2. Usual picks: in half of the lists or more.
//   3. This list's own choices: in under half (other lists pick other cards here).
//   4. Sideboard.
//   5. Upgrades: a card of step 2 or 3 that alone makes up 15%+ of the list's price. Lists without it
//      exist by definition, so it can wait while the deck is played with a cheaper card.
// Basic lands are left out (every player has them); a card without a price counts as free and is
// marked so the totals can say "≈".
import { isBasic, type Board } from "./cards";
import { CORE_SHARE, USUAL_SHARE } from "./thresholds";

export interface BuildCard {
  key: string;
  name: string;
  board: Board;
  qty: number;
  price: number | null; // one copy
  type_line: string | null;
}

export type StepKind = "core" | "usual" | "choices" | "side" | "upgrades";

export interface BuildStep {
  kind: StepKind;
  cards: (BuildCard & { share: number })[]; // share: of the archetype's lists, those playing it (that board)
  cost: number; // the step's copies × price
  total: number; // running total up to and including this step
  unpriced: number; // cards of the step without a price
}

export const UPGRADE_SHARE_OF_PRICE = 0.15;

const lineCost = (c: BuildCard) => c.qty * (c.price ?? 0);

/**
 * The steps of `cards` (one list), from `share` (card key → share of the archetype's lists playing it
 * in the main deck) and `sideShare` (the same for the sideboard). Empty steps are left out; cards in a
 * step go dearest first, so the line to look at comes first.
 */
export function buildOrder(cards: BuildCard[], share: Map<string, number>, sideShare: Map<string, number>): BuildStep[] {
  const list = cards.filter((c) => !isBasic(c.type_line));
  const price = list.reduce((s, c) => s + lineCost(c), 0);
  const kindOf = (c: BuildCard): StepKind => {
    if (c.board === "side") return "side";
    const s = share.get(c.key) ?? 0;
    if (s >= CORE_SHARE) return "core";
    if (price > 0 && lineCost(c) >= UPGRADE_SHARE_OF_PRICE * price) return "upgrades";
    return s >= USUAL_SHARE ? "usual" : "choices";
  };
  const order: StepKind[] = ["core", "usual", "choices", "side", "upgrades"];
  let total = 0;
  return order
    .map((kind) => {
      const cs = list
        .filter((c) => kindOf(c) === kind)
        .map((c) => ({
          ...c,
          share: (c.board === "side" ? sideShare : share).get(c.key) ?? 0,
        }))
        .sort((a, b) => lineCost(b) - lineCost(a) || a.name.localeCompare(b.name));
      const cost = cs.reduce((s, c) => s + lineCost(c), 0);
      total += cost;
      return {
        kind,
        cards: cs,
        cost,
        total,
        unpriced: cs.filter((c) => c.price === null).length,
      };
    })
    .filter((s) => s.cards.length > 0);
}
