// The digest of a hoser list (server only: node:crypto): each "tag<TAB>name" in order, one per line, md5 in hex. The
// twin of scraper/metasql.py hosers_digest, which site_meta.hosers_digest holds for the list agg_hosers was built from;
// cases in lib/__tests__/fixtures/hoser-digest.json (read by hoser-digest.test.ts and test_metasql_tables.py).
import { createHash } from "node:crypto";

export function hosersDigest(hosers: readonly { tag: string; name: string }[]): string {
  return createHash("md5")
    .update(hosers.map((h) => `${h.tag}\t${h.name}`).join("\n"), "utf8")
    .digest("hex");
}
