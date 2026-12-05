// The deck builder's sample hand (components/build/SampleHand.tsx): the main deck shuffled, seven cards drawn,
// a London mulligan (draw seven again, then put one card on the bottom per mulligan), and the next card drawn.
// Pure, with the random numbers passed in; unit-tested in lib/__tests__/builder-hand.test.ts.
//
//   let h = deal(library(lines), Math.random);        // seven cards
//   h = mulligan(h, Math.random);                       // seven new ones, one to put on the bottom
//   h = toBottom(h, 2);                                 // the third card of the hand goes under the library
//   h = draw(h);                                        // the next card
import type { Board } from "./cards";

export interface HandCard {
  id: number; // its place in the deck, so two copies of a card are told apart
  key: string;
  name: string;
}

export interface Hand {
  deck: HandCard[]; // the whole main deck, unshuffled: a mulligan reshuffles it
  hand: HandCard[];
  library: HandCard[]; // top first
  mulligans: number;
  bottom: number; // cards still to put on the bottom (London mulligan)
  drawn: number; // cards drawn after the opening hand
}

export const HAND_SIZE = 7;

/** The main deck as one card per copy. */
export function library(lines: { key: string; name: string; board: Board; qty: number }[]): HandCard[] {
  const out: HandCard[] = [];
  for (const l of lines) if (l.board === "main") for (let i = 0; i < l.qty; i++) out.push({ id: out.length, key: l.key, name: l.name });
  return out;
}

/** Fisher–Yates with `rng` (0 ≤ x < 1). */
export function shuffle<T>(xs: T[], rng: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A fresh opening hand of seven (fewer when the deck is smaller), after `mulligans` mulligans. */
export function deal(deck: HandCard[], rng: () => number, mulligans = 0): Hand {
  const s = shuffle(deck, rng);
  const hand = s.slice(0, HAND_SIZE);
  return { deck, hand, library: s.slice(HAND_SIZE), mulligans, bottom: Math.min(mulligans, hand.length), drawn: 0 };
}

/** One more mulligan: seven new cards, one more to put on the bottom. No more once the hand would be empty. */
export function mulligan(h: Hand, rng: () => number): Hand {
  if (h.mulligans + 1 >= Math.min(HAND_SIZE, h.deck.length)) return h;
  return deal(h.deck, rng, h.mulligans + 1);
}

/** Puts the hand's card at `index` on the bottom of the library, while the mulligan asks for it. */
export function toBottom(h: Hand, index: number): Hand {
  if (h.bottom <= 0 || index < 0 || index >= h.hand.length) return h;
  const card = h.hand[index];
  return { ...h, hand: h.hand.filter((_, i) => i !== index), library: [...h.library, card], bottom: h.bottom - 1 };
}

/** Draws the library's top card (once the mulligan's cards are on the bottom). */
export function draw(h: Hand): Hand {
  if (h.bottom > 0 || !h.library.length) return h;
  return { ...h, hand: [...h.hand, h.library[0]], library: h.library.slice(1), drawn: h.drawn + 1 };
}
