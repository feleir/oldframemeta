// Responsive Scryfall card images: both sizes from either stored URL.
import assert from "node:assert/strict";
import test from "node:test";
import { cardSrcSet, scryfallSize } from "../card-image";

const NORMAL = "https://cards.scryfall.io/normal/front/d/5/d573ef03.jpg?1783948684";
const SMALL = "https://cards.scryfall.io/small/front/d/5/d573ef03.jpg?1783948684";

test("scryfallSize: swaps the size segment only", () => {
  assert.equal(scryfallSize(NORMAL, "small"), SMALL);
  assert.equal(scryfallSize(SMALL, "normal"), NORMAL);
  assert.equal(scryfallSize(null, "small"), null);
  assert.equal(scryfallSize("https://example.com/a.jpg", "small"), "https://example.com/a.jpg");
});

test("cardSrcSet: small src, small and normal widths, from either size", () => {
  const want = { src: SMALL, srcSet: `${SMALL} 146w, ${NORMAL} 488w` };
  assert.deepEqual(cardSrcSet(NORMAL), want);
  assert.deepEqual(cardSrcSet(SMALL), want);
  assert.equal(cardSrcSet(undefined), null);
  assert.deepEqual(cardSrcSet("https://example.com/a.jpg"), { src: "https://example.com/a.jpg" });
});
