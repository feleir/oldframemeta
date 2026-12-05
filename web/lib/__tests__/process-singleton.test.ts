// processSingleton: one value per name and process, made once.
import assert from "node:assert/strict";
import test from "node:test";
import { processSingleton } from "../process-singleton";

test("processSingleton: one value per name, init runs once", () => {
  let calls = 0;
  const a = processSingleton("testSingleton", () => ({ n: ++calls }));
  const b = processSingleton("testSingleton", () => ({ n: ++calls }));
  assert.equal(a, b);
  assert.equal(calls, 1);
  assert.equal((globalThis as unknown as { __testSingleton: unknown }).__testSingleton, a);
  assert.notEqual(processSingleton("otherSingleton", () => ({ n: 0 })), a);
});
