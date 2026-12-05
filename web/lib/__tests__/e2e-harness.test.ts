// The browser harnesses (scripts/*.cjs) need a browser and data, so they never run here: check that each one
// at least parses.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

const scripts = path.join(import.meta.dirname, "..", "..", "scripts");

test("every harness parses", () => {
  const files = readdirSync(scripts).filter((f) => f.endsWith(".cjs"));
  assert.ok(files.includes("offline-e2e.cjs"), files.join(", "));
  for (const f of files) {
    const r = spawnSync(process.execPath, ["--check", path.join(scripts, f)]);
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
});
