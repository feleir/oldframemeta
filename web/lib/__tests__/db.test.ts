// SQLite meta DB runtime (lib/db.ts), site_meta reader (lib/queries/site-meta.ts), and Tigris S3
// syncer (lib/meta-sync.ts): read-only handles, UDFs (REGEXP, name_key), plain-object rows, atomic
// file swap detection & cache invalidation, metaDiskBytes, timedProbe, and SigV4 S3 sync.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { nameKey } from "../card-names";
import {
  allIn,
  availableFormats,
  closeAll,
  dataVersion,
  dbBusy,
  forceDataCheck,
  metaDir,
  metaDiskBytes,
  perDataVersion,
  ping,
  ProbeFailed,
  timedProbe,
} from "../db";
import { s3Configured, syncFromS3, type Manifest } from "../meta-sync";
import { siteMeta } from "../queries/site-meta";
import { cardNumbers, hasColumn, hasTable, LEAGUE_SQL, summaries } from "../queries/sql";

let tmpDir: string;
const prevEnv: Record<string, string | undefined> = {};

function saveEnv(keys: string[]) {
  for (const k of keys) prevEnv[k] = process.env[k];
}

function restoreEnv() {
  for (const [k, v] of Object.entries(prevEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function buildSqlite(filePath: string, opts: { syncedAt: string; label: string; extraEvent?: string }) {
  const db = new DatabaseSync(filePath);
  try {
    db.exec(`
      CREATE TABLE sync_info (synced_at TEXT);
      INSERT INTO sync_info VALUES ('${opts.syncedAt}');
      CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);
      INSERT INTO items VALUES (1, '${opts.label}');
      CREATE TABLE events (id INTEGER PRIMARY KEY, name TEXT, kind TEXT);
      INSERT INTO events VALUES
        (1, 'MTGO Premodern League 2026-10-01', 'league'),
        (2, 'Paper Open Championship', 'event'),
        (3, ${opts.extraEvent ? `'${opts.extraEvent}'` : "NULL"}, NULL);
      CREATE TABLE card_keys (key TEXT PRIMARY KEY, n INTEGER);
      INSERT INTO card_keys VALUES ('oracle-bolt', 7), ('oracle-plow', 11);
      CREATE TABLE agg_field (month TEXT);
      CREATE TABLE site_meta (
        first_month TEXT,
        last_month TEXT,
        latest_date TEXT,
        newest TEXT,
        price_date_eur TEXT,
        price_date_usd TEXT,
        countries TEXT,
        shared_lists INTEGER,
        hosers_digest TEXT,
        points_since TEXT
      );
      INSERT INTO site_meta VALUES (
        '2024-01',
        '2026-10',
        '2026-10-15',
        '[{"source":"tcdecks","date":"2026-10-15"}]',
        '2026-10-15',
        '2026-10-14',
        '[{"country":"DE","events":42}]',
        0,
        'abc123',
        NULL
      );
    `);
  } finally {
    db.close();
  }
}

before(() => {
  saveEnv(["META_DIR", "BUCKET_NAME", "META_BUCKET", "AWS_ENDPOINT_URL_S3", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"]);
  delete process.env.BUCKET_NAME;
  delete process.env.META_BUCKET;
  delete process.env.AWS_ENDPOINT_URL_S3;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "ofm-db-test-"));
  process.env.META_DIR = tmpDir;
  buildSqlite(path.join(tmpDir, "premodern.sqlite"), { syncedAt: "2026-10-01T00:00:00Z", label: "Premodern v1" });
});

after(() => {
  closeAll();
  restoreEnv();
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

test("metaDir, availableFormats, metaDiskBytes, and dbBusy reflect local SQLite files", async () => {
  assert.equal(metaDir(), tmpDir);
  assert.deepStrictEqual(await availableFormats(), ["premodern"]);

  const pmSize = statSync(path.join(tmpDir, "premodern.sqlite")).size;
  assert.equal(metaDiskBytes(), pmSize);

  const busy = dbBusy();
  assert.equal(busy.running, 0);
  assert.equal(busy.waiting, 0);
  assert.ok(busy.max > 0);

  // Add oldschool.sqlite and force a check.
  buildSqlite(path.join(tmpDir, "oldschool.sqlite"), { syncedAt: "2026-10-01T00:00:00Z", label: "Old School v1" });
  const osSize = statSync(path.join(tmpDir, "oldschool.sqlite")).size;
  assert.equal(metaDiskBytes(), pmSize + osSize);

  // Force reload by atomically replacing premodern.sqlite (commit marker).
  const tmpPm = path.join(tmpDir, ".premodern.swap1.tmp");
  buildSqlite(tmpPm, { syncedAt: "2026-10-01T01:00:00Z", label: "Premodern v1b" });
  renameSync(tmpPm, path.join(tmpDir, "premodern.sqlite"));
  forceDataCheck();

  assert.deepStrictEqual(await availableFormats(), ["premodern", "oldschool"]);
});

test("allIn queries both formats, returns plain-Object rows, and registers REGEXP and name_key UDFs", async () => {
  const pmRows = await allIn<{ id: number; name: string }>("premodern", "SELECT id, name FROM items");
  const osRows = await allIn<{ id: number; name: string }>("oldschool", "SELECT id, name FROM items");

  assert.equal(Object.getPrototypeOf(pmRows[0]), Object.prototype, "rows must not have null prototype");
  assert.deepStrictEqual(pmRows, [{ id: 1, name: "Premodern v1b" }]);
  assert.deepStrictEqual(osRows, [{ id: 1, name: "Old School v1" }]);

  // LEAGUE_SQL (e.kind = 'league', NULL-safe) and REGEXP UDF.
  const leagueRows = await allIn<{ id: number; league: number; re: number }>(
    "premodern",
    `SELECT e.id, ${LEAGUE_SQL} AS league, COALESCE(e.name REGEXP '\\bleague\\b' AND e.name REGEXP '\\bmtgo\\b', 0) AS re FROM events e ORDER BY e.id`,
  );
  assert.deepStrictEqual(leagueRows, [
    { id: 1, league: 1, re: 1 },
    { id: 2, league: 0, re: 0 },
    { id: 3, league: 0, re: 0 },
  ]);

  // Worker name_key UDF matches card-names.ts nameKey on every tricky case.
  const tricky = [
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
  const keyRows = await allIn<{ raw: string; k: string }>(
    "premodern",
    "SELECT value AS raw, name_key(value) AS k FROM json_each(?)",
    [JSON.stringify(tricky)],
  );
  assert.equal(keyRows.length, tricky.length);
  for (const r of keyRows) {
    assert.equal(r.k, nameKey(r.raw), `worker name_key mismatch for ${r.raw}`);
  }
  const nullKey = await allIn<{ k: string }>("premodern", "SELECT name_key(?) AS k", [null]);
  assert.deepStrictEqual(nullKey, [{ k: "" }]);
});

test("siteMeta, hasTable, hasColumn, summaries, and cardNumbers query SQLite cleanly", async () => {
  const meta = await siteMeta("premodern");
  assert.equal(meta.first_month, "2024-01");
  assert.equal(meta.last_month, "2026-10");
  assert.deepStrictEqual(meta.newest, [{ source: "tcdecks", date: "2026-10-15" }]);
  assert.deepStrictEqual(meta.countries, [{ country: "DE", events: 42 }]);
  assert.equal(meta.shared_lists, 0);
  assert.equal(meta.hosers_digest, "abc123");
  assert.equal(meta.points_since, null);

  assert.equal(await hasTable("events"), true);
  assert.equal(await hasTable("no_such_table"), false);
  assert.equal(await hasColumn("events", "name"), true);
  assert.equal(await hasColumn("events", "no_such_col"), false);

  const s = await summaries();
  assert.equal(s.has("agg_field"), true);
  assert.equal(s.has("site_meta"), true);
  assert.equal(s.has("card_keys"), true);
  assert.equal(s.has("agg_events"), false);

  const nums = await cardNumbers(["oracle-bolt", "oracle-missing", "oracle-plow"]);
  assert.deepStrictEqual(nums, new Map([["oracle-bolt", 7], ["oracle-missing", 0], ["oracle-plow", 11]]));
});

test("atomic fs.renameSync bumps dataVersion generation and invalidates result and perDataVersion caches", async () => {
  const v1 = await dataVersion();
  assert.equal(v1.synced, "2026-10-01T01:00:00Z");

  let loads = 0;
  const cached1 = await perDataVersion("test-key", async () => ++loads);
  const cached2 = await perDataVersion("test-key", async () => ++loads);
  assert.equal(cached1, 1);
  assert.equal(cached2, 1);

  const beforeRows = await allIn<{ name: string }>("premodern", "SELECT name FROM items WHERE id = ?", [1]);
  assert.deepStrictEqual(beforeRows, [{ name: "Premodern v1b" }]);

  // Atomically swap premodern.sqlite with a new version.
  const tmpPm = path.join(tmpDir, ".premodern.swap2.tmp");
  buildSqlite(tmpPm, { syncedAt: "2026-10-08T00:00:00Z", label: "Premodern v2" });
  renameSync(tmpPm, path.join(tmpDir, "premodern.sqlite"));
  forceDataCheck();

  const v2 = await dataVersion();
  assert.equal(v2.synced, "2026-10-08T00:00:00Z");
  assert.ok(v2.generation > v1.generation, "generation must increment on swap");

  const afterRows = await allIn<{ name: string }>("premodern", "SELECT name FROM items WHERE id = ?", [1]);
  assert.deepStrictEqual(afterRows, [{ name: "Premodern v2" }]);

  const cached3 = await perDataVersion("test-key", async () => ++loads);
  assert.equal(cached3, 2, "perDataVersion must reload after generation bump");
});

test("ping and timedProbe succeed on valid queries and timedProbe throws ProbeFailed on SQL error", async () => {
  await ping();
  const ms = await timedProbe("SELECT COUNT(*) AS n FROM items", [], 5_000);
  assert.equal(typeof ms, "number");
  assert.ok(ms >= 0);

  await assert.rejects(
    () => timedProbe("SELECT * FROM nonexistent_table", [], 5_000),
    (err: unknown) => err instanceof ProbeFailed && err.stage === "query",
  );
});

test("syncFromS3 downloads, gunzips, verifies SHA-256 & quick_check, respects 304 ETag, and degrades safely on S3 error", async () => {
  const s3Dir = mkdtempSync(path.join(os.tmpdir(), "ofm-s3-test-"));
  const srcPm = path.join(s3Dir, "src-pm.sqlite");
  const srcOs = path.join(s3Dir, "src-os.sqlite");
  buildSqlite(srcPm, { syncedAt: "2026-11-01T00:00:00Z", label: "From S3 PM" });
  buildSqlite(srcOs, { syncedAt: "2026-11-01T00:00:00Z", label: "From S3 OS" });

  const pmBuf = readFileSync(srcPm);
  const osBuf = readFileSync(srcOs);
  const pmGz = gzipSync(pmBuf);
  const osGz = gzipSync(osBuf);
  const pmSha = createHash("sha256").update(pmBuf).digest("hex");
  const osSha = createHash("sha256").update(osBuf).digest("hex");

  let failS3 = false;
  const requests: string[] = [];
  const manifest: Manifest = {
    version: "v-2026-11-01",
    synced_at: "2026-11-01T00:00:00Z",
    files: {
      premodern: { key: "v1/premodern.sqlite.gz", sha256: pmSha, bytes: pmBuf.length },
      oldschool: { key: "v1/oldschool.sqlite.gz", sha256: osSha, bytes: osBuf.length },
    },
  };
  const manifestEtag = '"etag-v1"';

  const server = createServer((req, res) => {
    requests.push(req.url ?? "");
    assert.match(req.headers.authorization ?? "", /^AWS4-HMAC-SHA256 Credential=testkey\/\d{8}\/auto\/s3\/aws4_request/);
    if (failS3) {
      res.writeHead(500);
      res.end("boom");
      return;
    }
    if (req.url === "/test-bucket/latest.json") {
      if (req.headers["if-none-match"] === manifestEtag) {
        res.writeHead(304, { etag: manifestEtag });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json", etag: manifestEtag });
      res.end(JSON.stringify(manifest));
      return;
    }
    if (req.url === "/test-bucket/v1/oldschool.sqlite.gz") {
      res.writeHead(200);
      res.end(osGz);
      return;
    }
    if (req.url === "/test-bucket/v1/premodern.sqlite.gz") {
      res.writeHead(200);
      res.end(pmGz);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");

  const destDir = path.join(s3Dir, "dest");
  process.env.BUCKET_NAME = "test-bucket";
  process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${addr.port}`;
  process.env.AWS_ACCESS_KEY_ID = "testkey";
  process.env.AWS_SECRET_ACCESS_KEY = "testsecret";
  process.env.AWS_REGION = "auto";

  try {
    assert.equal(s3Configured(), true);

    // Orphaned .*.tmp files are cleaned up at the start of sync.
    mkdirSync(destDir, { recursive: true });
    const orphanTmp = path.join(destDir, ".premodern.99999.tmp");
    writeFileSync(orphanTmp, "stale");

    // Cold sync downloads oldschool first, premodern last.
    const r1 = await syncFromS3(destDir, null);
    assert.deepStrictEqual(r1, { updated: true, version: "v-2026-11-01" });
    assert.equal(existsSync(orphanTmp), false);
    assert.deepStrictEqual(requests, [
      "/test-bucket/latest.json",
      "/test-bucket/v1/oldschool.sqlite.gz",
      "/test-bucket/v1/premodern.sqlite.gz",
    ]);
    assert.equal(existsSync(path.join(destDir, "premodern.sqlite")), true);
    assert.equal(existsSync(path.join(destDir, "oldschool.sqlite")), true);

    // Second sync hits 304 ETag and downloads nothing.
    const r2 = await syncFromS3(destDir, r1.version);
    assert.deepStrictEqual(r2, { updated: false, version: "v-2026-11-01" });
    assert.equal(requests.length, 4);

    // Transient 500 error while local premodern.sqlite exists degrades gracefully.
    failS3 = true;
    const r3 = await syncFromS3(destDir, "different-version");
    assert.deepStrictEqual(r3, { updated: false, version: "different-version" });

    // Cold start (no local premodern.sqlite) throws on S3 error.
    unlinkSync(path.join(destDir, "premodern.sqlite"));
    await assert.rejects(() => syncFromS3(destDir, null), /HTTP 500/);

    // SHA-256 mismatch on premodern after oldschool staged rejects and cleans up BOTH staged tmp files.
    failS3 = false;
    manifest.version = "v-bad-sha";
    manifest.files = {
      oldschool: { key: "v1/oldschool.sqlite.gz", sha256: osSha, bytes: osBuf.length },
      premodern: { key: "v1/premodern.sqlite.gz", sha256: "0".repeat(64), bytes: pmBuf.length },
    };
    await assert.rejects(() => syncFromS3(destDir, null), /SHA-256 mismatch/);
    assert.equal(existsSync(path.join(destDir, `.premodern.${process.pid}.tmp`)), false);
    assert.equal(existsSync(path.join(destDir, `.oldschool.${process.pid}.tmp`)), false);

    // Manifest without oldschool removes stale oldschool.sqlite.
    manifest.version = "v-pm-only";
    manifest.files = { premodern: { key: "v1/premodern.sqlite.gz", sha256: pmSha, bytes: pmBuf.length } };
    const r4 = await syncFromS3(destDir, null);
    assert.deepStrictEqual(r4, { updated: true, version: "v-pm-only" });
    assert.equal(existsSync(path.join(destDir, "premodern.sqlite")), true);
    assert.equal(existsSync(path.join(destDir, "oldschool.sqlite")), false);
  } finally {
    delete process.env.BUCKET_NAME;
    delete process.env.AWS_ENDPOINT_URL_S3;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
    delete process.env.AWS_REGION;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(s3Dir, { recursive: true, force: true });
  }
});
