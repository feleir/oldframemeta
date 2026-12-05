// The hoser list's digest (lib/hoser-digest.ts) on the cases scraper/metasql.py hosers_digest is tested on too.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hosersDigest } from "../hoser-digest";

test("the hoser digest is metasql's, case by case", () => {
  const doc = JSON.parse(readFileSync(new URL("./fixtures/hoser-digest.json", import.meta.url), "utf8")) as { cases: { hosers: [string, string][]; digest: string }[] };
  assert.ok(doc.cases.length >= 2);
  for (const c of doc.cases) assert.equal(hosersDigest(c.hosers.map(([tag, name]) => ({ tag, name }))), c.digest);
});
