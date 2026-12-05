// nameKey and its SQLite UDF twin agree (Æ, curly apostrophes, split cards, surrounding spaces),
// and the search folds. Runs unconditionally against an in-memory SQLite database.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fold, foldName, NAME_KEY_SQL, nameKey } from "../card-names";

const TRICKY = [
  "Æther Flash",
  "æther vial",
  "Gaea’s Cradle",
  "Gaea‘s Cradle",
  "Gaea's Cradle",
  "Fire // Ice",
  "  Lightning Bolt  ",
  "JÖTUN GRUNT",
  "Lim-Dûl's Vault",
  "Circle of Protection: Red",
];

test("nameKey: lower case, Æ as ae, curly apostrophes straight, trimmed", () => {
  assert.equal(nameKey("Æther Flash"), "aether flash");
  assert.equal(nameKey("Gaea’s Cradle"), "gaea's cradle");
  assert.equal(nameKey("Gaea‘s Cradle"), "gaea's cradle");
  assert.equal(nameKey("  Lightning Bolt  "), "lightning bolt");
  assert.equal(nameKey("Fire // Ice"), "fire // ice");
  assert.equal(nameKey("Lim-Dûl's Vault"), "lim-dûl's vault", "accents stay: exact matches keep them");
});

test("NAME_KEY_SQL uses the name_key SQLite UDF", () => {
  assert.equal(NAME_KEY_SQL("c.name"), "name_key(c.name)");
});

test("NAME_KEY_SQL gives what nameKey gives, on SQLite", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.function("name_key", { deterministic: true }, (v) => (v == null ? "" : nameKey(String(v))));
    const firstHalf = "CASE WHEN instr(value, ' // ') > 0 THEN substr(value, 1, instr(value, ' // ') - 1) ELSE value END";
    const rows = db
      .prepare(`SELECT value AS n, ${NAME_KEY_SQL("value")} AS k, ${NAME_KEY_SQL(firstHalf)} AS half FROM json_each(?)`)
      .all(JSON.stringify(TRICKY)) as { n: string; k: string; half: string }[];
    assert.equal(rows.length, TRICKY.length);
    for (const r of rows) {
      assert.equal(r.k, nameKey(r.n), r.n);
      assert.equal(r.half, nameKey(r.n.split(" // ")[0]), r.n);
    }
  } finally {
    db.close();
  }
});

test("search folds: accents, apostrophes and punctuation off; foldName reads Æ as ae", () => {
  assert.equal(fold("Lim-Dûl's Vault"), "lim duls vault");
  assert.equal(fold("Gaea’s Cradle"), "gaeas cradle");
  assert.equal(fold("  Fire // Ice "), "fire ice");
  assert.equal(foldName("Æther Flash"), "aether flash");
  assert.equal(fold("Æther Flash"), "ther flash", "the header search keeps Æ apart, as it always has");
});
