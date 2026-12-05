// storage.ts: reads fall back and writes are dropped when storage is missing or refuses.
import assert from "node:assert/strict";
import test from "node:test";
import { readJSON, readText, remove, writeJSON, writeText } from "../storage";
import { fakeStorage } from "./helpers/storage";

const g = globalThis as unknown as { localStorage?: Storage; sessionStorage?: Storage };

test("round trips text and JSON in each area", () => {
  g.localStorage = fakeStorage();
  g.sessionStorage = fakeStorage();
  assert.equal(readText("t"), "");
  assert.equal(writeText("t", "dark"), true);
  assert.equal(readText("t"), "dark");
  writeText("t", "");
  assert.equal(g.localStorage.getItem("t"), null);
  assert.deepEqual(readJSON("p", {}), {});
  writeJSON("p", { a: 1 }, "session");
  assert.deepEqual(readJSON("p", {}, "session"), { a: 1 });
  assert.deepEqual(readJSON("p", {}), {});
  g.localStorage.setItem("bad", "{");
  assert.deepEqual(readJSON("bad", [1]), [1]);
  writeText("x", "1");
  writeText("y", "1");
  remove("x", "y");
  assert.equal(readText("x") + readText("y"), "");
  remove("p", { area: "session" });
  assert.equal(readJSON("p", null, "session"), null);
});

test("never throws when storage is missing or refuses", () => {
  delete g.localStorage;
  delete g.sessionStorage;
  assert.equal(readText("t"), "");
  assert.equal(writeText("t", "x"), false);
  assert.deepEqual(readJSON("p", { d: 1 }), { d: 1 });
  assert.equal(writeJSON("p", 1, "session"), false);
  remove("p");
  const refusing = fakeStorage();
  refusing.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  g.localStorage = refusing;
  assert.equal(writeJSON("p", 1), false);
  delete g.localStorage;
});
