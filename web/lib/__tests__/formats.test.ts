// The one list of game formats and its guards (lib/formats.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { asFormat, FORMATS, GAME_FORMATS, isGameFormat, parseFormat } from "../formats";

test("GAME_FORMATS: FORMATS' keys, in order", () => {
  assert.deepEqual(GAME_FORMATS, ["premodern", "oldschool"]);
  assert.deepEqual(GAME_FORMATS, FORMATS.map((f) => f.key));
});

test("isGameFormat / parseFormat refuse, asFormat defaults to Premodern", () => {
  for (const f of GAME_FORMATS) {
    assert.ok(isGameFormat(f));
    assert.equal(parseFormat(f), f);
    assert.equal(asFormat(f), f);
  }
  for (const v of ["", "Premodern", "OLDSCHOOL", "modern", null, undefined, 1, ["premodern"], {}]) {
    assert.ok(!isGameFormat(v));
    assert.equal(parseFormat(v), null);
  }
  assert.equal(asFormat("modern"), "premodern");
  assert.equal(asFormat(null), "premodern");
});
