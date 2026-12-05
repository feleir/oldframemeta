import assert from "node:assert/strict";
import { test } from "node:test";
import { cardNameIndex, perVersion, resolveIn, type VersionSlots } from "../card-name-index";

const ROWS = [
  { oracle_id: "o-aether", name: "Æther Flash" },
  { oracle_id: "o-fire", name: "Fireblast" },
  { oracle_id: "o-fire-ice", name: "Fire // Ice" },
  { oracle_id: "o-gaea", name: "Gaea’s Cradle" },
];

test("filter values resolve by oracle id, by name as nameKey compares it, or stay raw", () => {
  const index = cardNameIndex(ROWS);
  assert.deepEqual(resolveIn(index, ["o-fire", " FIREBLAST ", "aether flash", "Gaea's Cradle", "Fire // Ice", "raw:Some Card", "Nope"]), [
    { value: "o-fire", key: "o-fire", name: "Fireblast" },
    { value: " FIREBLAST ", key: "o-fire", name: "Fireblast" },
    { value: "aether flash", key: "o-aether", name: "Æther Flash" },
    { value: "Gaea's Cradle", key: "o-gaea", name: "Gaea’s Cradle" },
    { value: "Fire // Ice", key: "o-fire-ice", name: "Fire // Ice" },
    { value: "raw:Some Card", key: "raw:Some Card", name: "Some Card" },
    { value: "Nope", key: null, name: "Nope" },
  ]);
  // As the SQL did: the whole name only, not a split card's first half.
  assert.equal(resolveIn(index, ["Fire"])[0].key, null);
});

test("the first row of a name wins", () => {
  const index = cardNameIndex([
    { oracle_id: "a", name: "Same" },
    { oracle_id: "b", name: "same" },
  ]);
  assert.equal(resolveIn(index, ["SAME"])[0].key, "a");
  assert.equal(resolveIn(index, ["b"])[0].name, "same");
});

test("perVersion loads once per slot and generation, shares a load in flight, and retries a failed one", async () => {
  const slots: VersionSlots<string> = new Map();
  let loads = 0;
  const load = (v: string) => async () => {
    loads++;
    return v;
  };
  const [a, b] = await Promise.all([perVersion(slots, "premodern", 1, load("x")), perVersion(slots, "premodern", 1, load("y"))]);
  assert.deepEqual([a, b, loads], ["x", "x", 1]);
  assert.equal(await perVersion(slots, "oldschool", 1, load("os")), "os");
  assert.equal(await perVersion(slots, "premodern", 2, load("z")), "z");
  assert.equal(loads, 3);
  assert.equal(slots.size, 2); // one per slot: the old generation is gone

  await assert.rejects(
    perVersion(slots, "premodern", 3, async () => {
      throw new Error("down");
    }),
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(slots.has("premodern"), false);
  assert.equal(await perVersion(slots, "premodern", 3, load("again")), "again");
});

test("perVersion never replaces a newer generation's value with an older one", async () => {
  const slots: VersionSlots<string> = new Map();
  let loads = 0;
  const load = (v: string) => async () => {
    loads++;
    return v;
  };
  assert.equal(await perVersion(slots, "premodern", 5, load("new")), "new");
  // A caller that read the version before the data load: it gets the newer value, nothing reloads.
  assert.equal(await perVersion(slots, "premodern", 4, load("old")), "new");
  assert.equal(await perVersion(slots, "premodern", 5, load("again")), "new");
  assert.equal(loads, 1);
  assert.equal(slots.get("premodern")?.generation, 5);
});
