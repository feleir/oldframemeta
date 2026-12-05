// Shared test data for the builder's tests: one CardData factory, so a new CardData field is one edit here.
import type { CardData } from "../../builder";

/** A legal card with no cost, price, product or image unless `extra` gives them. */
export const cardData = (key: string, name: string, type_line: string, extra: Partial<CardData> = {}): CardData => ({
  key,
  name,
  type_line,
  mana_cost: null,
  cmc: null,
  price: null,
  product_id: null,
  image: null,
  thumb: null,
  legality: "legal",
  ...extra,
});
