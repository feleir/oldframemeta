import assert from "node:assert/strict";
import test from "node:test";
import { encodeState } from "../builder";
import { cleanName, deleteDeck, exportDecks, freeName, importDecks, renameDeck, upsertDeck, type SavedDeck } from "../saved-decks";

const hash = (n: number, format: "premodern" | "oldschool" = "premodern") =>
  encodeState({
    arch: "burn",
    format,
    deck: null,
    lines: [
      { name: "Lightning Bolt", qty: n, board: "main" },
      { name: "Pyroblast", qty: 2, board: "side" },
    ],
  });
const deck = (id: string, name: string, savedAt: number, n = 4, format: "premodern" | "oldschool" = "premodern"): SavedDeck => ({
  id,
  name,
  format,
  hash: hash(n, format),
  main: n,
  side: 2,
  savedAt,
});

test("upsert replaces by id, keeps newest first; rename and delete", () => {
  let list = upsertDeck([], deck("a", "Burn", 1));
  list = upsertDeck(list, deck("b", "Burn, budget", 2, 3));
  assert.deepEqual(
    list.map((d) => d.id),
    ["b", "a"],
  );
  list = upsertDeck(list, { ...deck("a", "Burn", 3, 2) });
  assert.deepEqual(
    list.map((d) => [d.id, d.main]),
    [
      ["a", 2],
      ["b", 3],
    ],
  );
  list = renameDeck(list, "b", "  Budget   Burn \n");
  assert.equal(list.find((d) => d.id === "b")?.name, "Budget Burn");
  assert.equal(renameDeck(list, "b", "   ").find((d) => d.id === "b")?.name, "Budget Burn", "an empty name keeps the old one");
  assert.deepEqual(
    deleteDeck(list, "a").map((d) => d.id),
    ["b"],
  );
});

test("names: one line, capped; a free name per format", () => {
  assert.equal(cleanName("x".repeat(200)).length, 80);
  assert.equal(cleanName(""), "Deck");
  const list = [deck("a", "Burn", 1), deck("b", "Burn (2)", 2), deck("c", "Burn (3)", 3, 4, "oldschool")];
  assert.equal(freeName(list, "premodern", "Burn"), "Burn (3)");
  assert.equal(freeName(list, "oldschool", "Burn"), "Burn");
  assert.equal(freeName(list, "premodern", "Elves"), "Elves");
});

test("export then import: a round trip; nothing duplicated; the newer save wins; junk is refused", () => {
  const list = [deck("a", "Burn", 10), deck("b", "Budget", 20, 3)];
  const file = exportDecks(list, 1_700_000_000_000);
  // Into an empty browser: both come back.
  const fresh = importDecks(file, []);
  assert.equal(fresh.added, 2);
  assert.deepEqual(
    fresh.list.map((d) => d.id),
    ["b", "a"],
  );
  // Into the same browser: nothing added.
  assert.deepEqual([importDecks(file, list).added, importDecks(file, list).skipped], [0, 2]);
  // An older backup doesn't undo a later edit here; a newer one updates it.
  const edited = upsertDeck(list, { ...deck("a", "Burn", 30, 1) });
  assert.equal(importDecks(file, edited).list.find((d) => d.id === "a")?.main, 1);
  const newer = exportDecks([deck("a", "Burn", 40, 2)], 0);
  assert.equal(importDecks(newer, edited).list.find((d) => d.id === "a")?.main, 2);
  // The same deck under another id is not added twice.
  assert.equal(importDecks(exportDecks([{ ...deck("z", "Same", 5) }], 0), list).added, 0);
  // Not a decks file, broken entries.
  assert.ok(importDecks("hello", list).error);
  assert.ok(importDecks(JSON.stringify({ decks: [] }), list).error);
  const broken = JSON.stringify({ kind: "oldframemeta-decks", version: 1, decks: [{ id: "q", name: "x", format: "premodern", hash: "nope" }, deck("c", "Ok", 1)] });
  assert.deepEqual([importDecks(broken, []).added, importDecks(broken, []).skipped], [1, 1]);
  // A deck whose link says another format than its entry is refused.
  const wrong = JSON.stringify({ kind: "oldframemeta-decks", version: 1, decks: [{ ...deck("w", "W", 1), format: "oldschool" }] });
  assert.equal(importDecks(wrong, []).added, 0);
});

test("rename is a new save: savedAt moves on, a no-op rename changes nothing", () => {
  const list = [deck("a", "Burn", 100), deck("b", "Sligh", 50, 3)];
  const r = renameDeck(list, "b", "Sligh, budget", 1000);
  assert.deepEqual(
    r.map((d) => [d.id, d.name, d.savedAt]),
    [
      ["b", "Sligh, budget", 1000],
      ["a", "Burn", 100],
    ],
  );
  // A clock behind the last save still moves it on.
  assert.equal(renameDeck(list, "a", "Burn 2", 10).find((d) => d.id === "a")?.savedAt, 101);
  assert.equal(renameDeck(list, "a", " Burn ", 1000), list, "same name: nothing changed, nothing to send");
  assert.equal(renameDeck(list, "a", "  ", 1000), list);
});
