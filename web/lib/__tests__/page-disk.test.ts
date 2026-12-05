// The page cache on disk (lib/page-disk.ts) with the store (lib/page-store.ts) as lib/page-cache.ts wires them:
// serialisation, a restart's round trip, version handling (before and after the database confirms a version),
// another build's pages, eviction, corrupt files, the privacy drop and its mark, and that nothing personal is ever
// written.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { keyOf, NEXT_DYNAMIC_CACHE_CONTROL, normalPath, pageBytes } from "../page-cache-rules";
import { deserialize, fileName, PageDisk, persistable, serialize, type KeptPage } from "../page-disk";
import { firstVersion, PageStore } from "../page-store";

const MIN = 60_000;
const HOUR = 60 * MIN;
const HOST = "oldframemeta.com";
const SITE = "https://oldframemeta.com";

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "page-disk-"));
}

function page(url: string, synced: string, at: number, o: Partial<KeptPage> = {}): KeptPage {
  const body = gzipSync(Buffer.from(`<html>${url} ${synced}</html>`));
  const headers: [string, string | string[]][] = [
    ["content-type", "text/html; charset=utf-8"],
    ["cache-control", NEXT_DYNAMIC_CACHE_CONTROL],
  ];
  const replay = { host: HOST, "accept-encoding": "gzip", cookie: "format=premodern" };
  return { at, synced, status: 200, headers, body, gzip: true, url, path: url.split("?")[0], replay, bytes: pageBytes(body.length, url, headers, replay), ...o };
}

/** A store wired to a disk as lib/page-cache.ts does it, with its own clock. */
function wired(dir: string, o: { build?: string; maxBytes?: number; clock?: { t: number } } = {}) {
  const clock = o.clock ?? { t: 10 * HOUR };
  const disk = new PageDisk({ dir, maxBytes: o.maxBytes ?? 1_000_000, build: o.build ?? "b1", log: () => {} });
  assert.equal(disk.open(), true);
  const store: PageStore<KeptPage> = new PageStore<KeptPage>({
    maxBytes: o.maxBytes ?? 1_000_000,
    maxEntries: 100,
    ttlMs: 6 * HOUR,
    maxStaleMs: 30 * MIN,
    now: () => clock.t,
    onPut: (k, p) => disk.write(k, p as KeptPage),
    onDrop: (k) => disk.remove(k),
  });
  let diskVersion: string | null = null;
  /** A start: read the disk back into the store (page-cache.ts openDisk). */
  const start = () => {
    const loaded = disk.load();
    store.restore(loaded.pages, loaded.superseded);
    diskVersion = loaded.current ?? (loaded.pages.length ? "" : null);
    return loaded;
  };
  /** The database's first version after the start (page-cache.ts refreshVersion). */
  const confirm = async (db: string) => {
    const what = diskVersion === null ? null : firstVersion(diskVersion, db);
    store.setVersion(db);
    await disk.saveVersions(store.current, store.superseded);
    return what;
  };
  const files = () => fs.readdirSync(path.join(dir, "pages")).sort();
  return { disk, store, clock, start, confirm, files };
}

/** A first process that keeps `pages` under version `v` and stops. */
async function before(dir: string, v: string, pages: [string, KeptPage][], o: { build?: string } = {}) {
  const a = wired(dir, o);
  a.store.setVersion(v);
  await a.disk.saveVersions(a.store.current, a.store.superseded);
  for (const [k, p] of pages) a.store.put(k, p);
  await a.disk.idle();
  return a;
}

test("serialize / deserialize: a round trip keeps the key, versions, created time, headers and body", () => {
  const p = page("/archetypes?format=oldschool", "2026-11-21 09:47 edited 2026-11-21 10:00", 12345);
  const buf = serialize("key\u0000/archetypes", p, "build-1");
  const d = deserialize(buf, fileName("key\u0000/archetypes"));
  assert.ok(d);
  assert.equal(d.key, "key\u0000/archetypes");
  assert.equal(d.build, "build-1");
  assert.equal(d.page.synced, p.synced);
  assert.equal(d.page.at, 12345);
  assert.deepEqual(d.page.headers, p.headers);
  assert.deepEqual(d.page.replay, p.replay);
  assert.equal(d.page.url, p.url);
  assert.equal(d.page.path, "/archetypes");
  assert.ok(d.page.body.equals(p.body));
});

test("deserialize refuses partial, corrupt and misplaced files", () => {
  const buf = serialize("k", page("/", "v1", 1), "b1");
  assert.equal(deserialize(buf.subarray(0, buf.length - 3)), null); // cut off
  assert.equal(deserialize(buf.subarray(0, 20)), null); // cut inside the header line
  const flipped = Buffer.from(buf);
  flipped[flipped.length - 1] ^= 0xff;
  assert.equal(deserialize(flipped), null); // checksum
  assert.equal(deserialize(Buffer.from("not a page at all")), null);
  assert.equal(deserialize(Buffer.alloc(0)), null);
  assert.equal(deserialize(Buffer.concat([Buffer.from("OFMPAGE1\n{not json\n"), Buffer.from("x")])), null);
  assert.equal(deserialize(Buffer.from('OFMPAGE1\n{"key":1}\n')), null); // wrong types
  assert.equal(deserialize(buf, fileName("another key")), null); // under another key's name
  assert.ok(deserialize(buf, fileName("k")));
});

test("file names are a hash of the key: never the URL, no path traversal", () => {
  for (const key of ["premodern\u0000eur\u0000\u0000\u0000/../../etc/passwd", "/a/b?c=d", "..", "/"]) {
    const n = fileName(key);
    assert.match(n, /^[0-9a-f]{64}\.page$/);
    assert.ok(!n.includes("etc") && !n.includes("/"), n);
  }
  assert.notEqual(fileName("/a"), fileName("/b"));
});

test("private answers, errors and foreign cookies stay off disk", async () => {
  assert.equal(persistable(page("/", "v1", 1)), true);
  assert.equal(persistable(page("/", "v1", 1, { status: 404 })), false);
  assert.equal(persistable(page("/", "v1", 1, { headers: [["cache-control", "private, max-age=60"]] })), false);
  assert.equal(persistable(page("/", "v1", 1, { headers: [["x-no-page-cache", "1"]] })), false);
  assert.equal(persistable(page("/", "v1", 1, { headers: [["set-cookie", "sid=1"]] })), false);

  const dir = tmp();
  const { disk, store, files } = wired(dir);
  store.setVersion("v1");
  store.put("private", page("/", "v1", 1, { headers: [["cache-control", "private, max-age=60"]] }));
  store.put("optout", page("/", "v1", 1, { headers: [["x-no-page-cache", "1"]] }));
  store.put("public", page("/", "v1", 1));
  await disk.idle();
  assert.deepEqual(files(), [fileName("public")]);
  // A non-persistable page planted in the directory is deleted at start, not served.
  fs.writeFileSync(path.join(dir, "pages", fileName("planted")), serialize("planted", page("/", "v1", 1, { headers: [["x-no-page-cache", "1"]] }), "b1"));
  const again = wired(dir);
  again.start();
  assert.equal(again.store.peek("planted"), undefined);
  assert.ok(!again.files().includes(fileName("planted")));
});

test("percent-encoded paths: invalid encoding is refused, valid UTF-8 paths are kept", () => {
  assert.equal(normalPath("/a/../b?x=1"), "/b");
  assert.equal(normalPath("/%E0%A4%A"), null);
  assert.equal(keyOf({ method: "GET", url: "/%E0%A4%A", headers: { host: HOST } }, HOST, SITE), null); // does not decode
  assert.equal(persistable(page("/%E0%A4%A", "v1", 1)), false);
  assert.ok(keyOf({ method: "GET", url: "/archetypes/%C3%A9lves", headers: { host: HOST } }, HOST, SITE));
  assert.equal(persistable(page("/archetypes/%C3%A9lves", "v1", 1)), true);
});

test("a restart: pages are stale until the database confirms their version, then hits with no render", async () => {
  const dir = tmp();
  const a = await before(dir, "v1", [
    ["/", page("/", "v1", 10 * HOUR)],
    ["/events", page("/events", "v1", 10 * HOUR)],
  ]);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, "pages")).mode & 0o777, 0o700);
  for (const f of a.files()) assert.equal(fs.statSync(path.join(dir, "pages", f)).mode & 0o777, 0o600);

  const b = wired(dir, { clock: { t: a.clock.t + MIN } });
  const loaded = b.start();
  assert.equal(loaded.current, "v1");
  // Before the database answers: no version is current, nothing is a hit (page-cache.ts serves these as stale).
  assert.equal(b.store.current, null);
  const early = b.store.lookup("/");
  assert.equal(early.state, "stale");
  assert.ok(early.state === "stale" && early.page.body.equals(page("/", "v1", 0).body));
  // The database says the same version: hits.
  assert.equal(await b.confirm("v1"), "fresh");
  assert.equal(b.store.lookup("/").state, "hit");
  assert.equal(b.store.lookup("/events").state, "hit");
});

test("a restart after a data load: older pages are stale (served while re-rendered), within the stale limit", async () => {
  const dir = tmp();
  await before(dir, "2026-11-21 09:00", [["/", page("/", "2026-11-21 09:00", 10 * HOUR)]]);
  // Down while a data load ran: stale from the confirmation, for 30 minutes.
  const clock = { t: 10 * HOUR + 10 * MIN };
  const b = wired(dir, { clock });
  b.start();
  assert.equal(await b.confirm("2026-11-21 11:00"), "stale");
  assert.equal(b.store.lookup("/").state, "stale");
  assert.equal(b.store.wantsRevalidation("/"), true);
  clock.t += 29 * MIN;
  assert.equal(b.store.lookup("/").state, "stale");
  clock.t += 2 * MIN;
  assert.equal(b.store.lookup("/").state, "miss"); // expired: dropped, file too
  await b.disk.idle();
  assert.deepEqual(b.files(), []);
  assert.equal(firstVersion("", "2026-11-21 09:00"), "stale");
  assert.equal(firstVersion("2026-11-21 09:00", "2026-11-21 09:00"), "fresh");
});

test("a version replaced before the restart keeps its replacement time (the stale limit is not reset)", async () => {
  const dir = tmp();
  const a = wired(dir);
  a.store.setVersion("v1");
  a.store.put("/", page("/", "v1", a.clock.t));
  a.clock.t += MIN;
  a.store.setVersion("v2"); // v1 replaced now
  await a.disk.saveVersions(a.store.current, a.store.superseded);
  a.store.put("/events", page("/events", "v2", a.clock.t));
  await a.disk.idle();

  const clock = { t: a.clock.t + 20 * MIN };
  const b = wired(dir, { clock });
  b.start();
  await b.confirm("v2");
  assert.equal(b.store.lookup("/events").state, "hit");
  assert.equal(b.store.lookup("/").state, "stale");
  clock.t += 11 * MIN; // 31 minutes after v1 was replaced
  assert.equal(b.store.lookup("/").state, "miss");
});

test("a page another build rendered (a deploy) is deleted at start, never served", async () => {
  const dir = tmp();
  await before(dir, "v1", [["/", page("/", "v1", 10 * HOUR)]], { build: "old" });
  const b = wired(dir, { build: "new", clock: { t: 10 * HOUR + MIN } });
  const loaded = b.start();
  assert.deepEqual(loaded.pages, []);
  assert.equal(loaded.dropped, 1);
  assert.deepEqual(b.files(), []);
  await b.confirm("v1");
  assert.equal(b.store.lookup("/").state, "miss");
});

test("build-id mismatch unlinks stale .page files without reading or hashing them", async (t) => {
  const dir = tmp();
  await before(
    dir,
    "v1",
    [
      ["/", page("/", "v1", 10 * HOUR)],
      ["/events", page("/events", "v1", 10 * HOUR)],
      ["/cards", page("/cards", "v1", 10 * HOUR)],
    ],
    { build: "build-old" },
  );
  const readPaths: string[] = [];
  const origRead = fs.readFileSync;
  t.mock.method(fs, "readFileSync", ((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (typeof p === "string") readPaths.push(p);
    return (origRead as (...a: unknown[]) => unknown)(p, ...rest);
  }) as typeof fs.readFileSync);

  const b = wired(dir, { build: "build-new", clock: { t: 10 * HOUR + MIN } });
  const loaded = b.start();
  assert.deepEqual(loaded.pages, []);
  assert.equal(loaded.dropped, 3);
  assert.deepEqual(b.files(), []);
  assert.deepEqual(
    readPaths.filter((p) => p.endsWith(".page")),
    [],
    "must not read .page files when build-id already mismatches",
  );
  assert.equal(fs.readFileSync(path.join(dir, "build-id"), "utf8").trim(), "build-new");
});

test("pages older than the TTL plus the stale limit are dropped at start; without a versions file pages wait for the database", async () => {
  const dir = tmp();
  await before(dir, "v1", [
    ["/old", page("/old", "v1", 10 * HOUR - 7 * HOUR)],
    ["/", page("/", "v1", 10 * HOUR)],
  ]);
  fs.rmSync(path.join(dir, "versions.json"), { force: true });

  const b = wired(dir, { clock: { t: 10 * HOUR + MIN } });
  const loaded = b.start();
  assert.equal(loaded.current, null);
  assert.equal(b.store.lookup("/").state, "stale"); // before the database answers
  assert.equal(await b.confirm("v1"), "stale"); // an unknown version is never taken as current...
  assert.equal(b.store.lookup("/").state, "hit"); // ...but a page rendered under the version the database names is current
  assert.equal(b.store.lookup("/old").state, "miss");
  await b.disk.idle();
  assert.deepEqual(b.files(), [fileName("/")]);
});

test("eviction in memory deletes the file; the disk keeps to the byte budget on its own too", async () => {
  const dir = tmp();
  const one = serialize("/a", page("/a", "v1", 0), "b1").length;
  // Room for about three pages in memory (bytes counted as in memory) and on disk.
  const a = wired(dir, { maxBytes: Math.max(one, page("/a", "v1", 0).bytes) * 3 + 10 });
  a.store.setVersion("v1");
  for (const [i, k] of ["/a", "/b", "/c", "/d", "/e"].entries()) a.store.put(k, page(k, "v1", a.clock.t + i));
  await a.disk.idle();
  const inMemory = [...a.store.pages.keys()];
  assert.ok(inMemory.length <= 3 && !inMemory.includes("/a"));
  assert.deepEqual(a.files(), inMemory.map(fileName).sort());
  assert.equal(a.disk.index.size, inMemory.length);
  // A clean 404 drops the page, and its file.
  a.store.drop(inMemory[0]);
  await a.disk.idle();
  assert.ok(!a.files().includes(fileName(inMemory[0])));

  // The disk alone: written past the budget, the oldest files go.
  const dir2 = tmp();
  const disk = new PageDisk({ dir: dir2, maxBytes: one * 2 + 10, build: "b1", log: () => {} });
  disk.open();
  for (const [i, k] of ["/a", "/b", "/c"].entries()) disk.write(k, page(k, "v1", i));
  await disk.idle();
  assert.deepEqual(fs.readdirSync(path.join(dir2, "pages")).sort(), [fileName("/b"), fileName("/c")].sort());
});

test("a page too big for the disk budget removes the key's older file instead of leaving it", async () => {
  const dir = tmp();
  const small = page("/", "v1", 1);
  const budget = serialize("/", small, "b1").length + 100;
  const disk = new PageDisk({ dir, maxBytes: budget, build: "b1", log: () => {} });
  disk.open();
  disk.write("/", small);
  await disk.idle();
  assert.deepEqual(fs.readdirSync(path.join(dir, "pages")), [fileName("/")]);
  disk.write("/", page("/", "v2", 2, { body: Buffer.alloc(budget * 2) }));
  await disk.idle();
  assert.deepEqual(fs.readdirSync(path.join(dir, "pages")), []);
  assert.equal(disk.index.size, 0);
  assert.equal(disk.total, 0);
});

test("corrupt, partial, misplaced and temporary files are skipped and deleted at start", async () => {
  const dir = tmp();
  const a = await before(dir, "v1", [["/", page("/", "v1", 10 * HOUR)]]);
  const pages = path.join(dir, "pages");
  const good = serialize("/x", page("/x", "v1", a.clock.t), "b1");
  fs.writeFileSync(path.join(pages, fileName("/cut")), good.subarray(0, good.length - 10));
  fs.writeFileSync(path.join(pages, fileName("/junk")), "junk");
  fs.writeFileSync(path.join(pages, fileName("/moved")), good); // /x's page under another key's name
  fs.writeFileSync(path.join(pages, `.${fileName("/y")}.abc.tmp`), good.subarray(0, 5)); // a crash mid-write
  fs.writeFileSync(path.join(pages, "stray.txt"), "?");

  const b = wired(dir, { clock: { t: a.clock.t + MIN } });
  const loaded = b.start();
  assert.equal(loaded.pages.length, 1);
  assert.equal(loaded.dropped, 5);
  assert.deepEqual(b.files(), [fileName("/")]);
  await b.confirm("v1");
  assert.equal(b.store.lookup("/").state, "hit");

  // An unreadable versions file is deleted and treated as no remembered version.
  fs.writeFileSync(path.join(dir, "versions.json"), "{");
  const c = wired(dir, { clock: { t: a.clock.t + MIN } });
  const l = c.start();
  assert.equal(l.current, null);
  assert.equal(l.pages.length, 1);
});

test("a directory that cannot be made turns persistence off, and every call is then a no-op", async () => {
  const dir = tmp();
  const file = path.join(dir, "a-file");
  fs.writeFileSync(file, "x");
  const disk = new PageDisk({ dir: path.join(file, "sub"), maxBytes: 1000, build: "b1", log: () => {} });
  assert.equal(disk.open(), false);
  disk.write("/", page("/", "v1", 0));
  assert.deepEqual(disk.load().pages, []);
});
