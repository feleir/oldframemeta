// The page cache's pages on disk (lib/page-cache.ts, PAGE_CACHE_DIR), so a plain restart (a secret change, a machine
// restart, a crash) does not start with an empty cache and re-render every page against the database (incident of
// 21 Nov 2026, docs/incidents/2026-11-21-site-busy-during-rollout.md). A deploy still starts cold: pages of another
// build are deleted at start (below). Unit-tested in lib/__tests__/page-disk.test.ts.
//
// Layout under PAGE_CACHE_DIR (mode 0700, files 0600: the app user only):
//   pages/<sha256 of the cache key>.page   one kept page (`serialize`); never a URL in a file name
//   versions.json                          the data version that was current, when older ones were replaced, and
//                                          whether a privacy edit is under way (`setPrivacyPending`)
// The disk mirrors the memory store (lib/page-store.ts onPut / onDrop): a page is written, asynchronously, when it
// is kept, and deleted when it leaves memory (evicted, expired, dropped by a 404 or by a privacy edit). Each write
// is a temporary file renamed into place, and the operations on one file run in order. The files are also bounded
// on their own by the same byte budget (PAGE_CACHE_MB), oldest first. At start `load` reads them back: a file that
// does not parse, fails its checksum, sits under the wrong name or is not a page the cache may keep
// (`persistable`) is deleted, as are temporary files left by a crash.
//
// A page rendered by another build (a deploy) is deleted at start, never served: its HTML names that build's
// assets, and its Server Function ids and RSC payload belong to that build ("Failed to find Server Action").
// A privacy edit (lib/live-apply.ts) marks versions.json before it commits and clears the mark once the older pages'
// files are deleted (lib/page-cache.ts dataChanged). A start that finds the mark (or an unreadable versions.json)
// deletes every page file, so a crash between the two never brings back a page the edit took off the site.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { keepable, normalPath, pageBytes } from "./page-cache-rules";
import type { StoredPage } from "./page-store";

/** A kept page as lib/page-cache.ts holds it. */
export interface KeptPage extends StoredPage {
  status: number;
  headers: [string, string | string[]][];
  body: Buffer;
  gzip: boolean;
  url: string; // path and query, to render it again
  path: string; // the pathname, to find the pages an admin edit names
  replay: Record<string, string>; // the request headers to render it again with (lib/page-cache-rules.ts replayHeaders)
}

const MAGIC = "OFMPAGE1\n";
const PAGE_FILE = /^[0-9a-f]{64}\.page$/;
const BUILD_FILE = "build-id";
const MAX_META = 64 * 1024;

/** The file a cache key is kept in: a hash, so no URL (nor `..`, `/`) ever reaches the file system. */
export function fileName(key: string): string {
  return `${createHash("sha256").update(key).digest("hex")}.page`;
}

/**
 * Whether a page may be written to or read from disk: the same rules as keeping it in memory, checked again.
 * Only a valid path, a 200 without Set-Cookie, and headers lib/page-cache-rules.ts keepable allows.
 */
export function persistable(page: Pick<KeptPage, "status" | "headers" | "path" | "url" | "replay">): boolean {
  if (page.status !== 200) return false;
  for (const p of [page.path, page.url]) {
    if (normalPath(p) === null) return false;
  }
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of page.headers) headers[k.toLowerCase()] = v;
  if (headers["set-cookie"] !== undefined) return false; // never kept in memory either (SKIP)
  return keepable(200, headers) !== null;
}

interface Meta {
  key: string;
  build: string;
  synced: string;
  at: number;
  status: number;
  headers: [string, string | string[]][];
  gzip: boolean;
  url: string;
  path: string;
  replay: Record<string, string>;
  size: number;
  sha256: string;
}

/** A page as one file: a magic line, one line of JSON (key, versions, created time, headers, body size and checksum), the body. */
export function serialize(key: string, page: KeptPage, build: string): Buffer {
  const meta: Meta = {
    key,
    build,
    synced: page.synced,
    at: page.at,
    status: page.status,
    headers: page.headers,
    gzip: page.gzip,
    url: page.url,
    path: page.path,
    replay: page.replay,
    size: page.body.length,
    sha256: createHash("sha256").update(page.body).digest("hex"),
  };
  return Buffer.concat([Buffer.from(MAGIC), Buffer.from(`${JSON.stringify(meta)}\n`), page.body]);
}

const isStr = (v: unknown): v is string => typeof v === "string";
const headerList = (v: unknown): v is [string, string | string[]][] =>
  Array.isArray(v) && v.every((h) => Array.isArray(h) && h.length === 2 && isStr(h[0]) && (isStr(h[1]) || (Array.isArray(h[1]) && h[1].every(isStr))));
const strRecord = (v: unknown): v is Record<string, string> => !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(isStr);

/** A file read back, or null when it is not a whole, valid page (`name`: the file it came from must be its key's). */
export function deserialize(buf: Buffer, name?: string): { key: string; build: string; page: Omit<KeptPage, "bytes"> } | null {
  if (buf.length < MAGIC.length || buf.subarray(0, MAGIC.length).toString("latin1") !== MAGIC) return null;
  const nl = buf.indexOf(10, MAGIC.length);
  if (nl < 0 || nl - MAGIC.length > MAX_META) return null;
  let m: Partial<Meta>;
  try {
    m = JSON.parse(buf.subarray(MAGIC.length, nl).toString("utf8")) as Partial<Meta>;
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  if (!isStr(m.key) || !isStr(m.build) || !isStr(m.synced) || !isStr(m.url) || !isStr(m.path) || !isStr(m.sha256)) return null;
  if (!Number.isFinite(m.at) || !Number.isInteger(m.status) || typeof m.gzip !== "boolean" || !Number.isInteger(m.size)) return null;
  if (!headerList(m.headers) || !strRecord(m.replay)) return null;
  if (name !== undefined && fileName(m.key) !== name) return null;
  const body = buf.subarray(nl + 1);
  if (body.length !== m.size || createHash("sha256").update(body).digest("hex") !== m.sha256) return null;
  return {
    key: m.key,
    build: m.build,
    page: { at: m.at as number, synced: m.synced, status: m.status as number, headers: m.headers, body: Buffer.from(body), gzip: m.gzip, url: m.url, path: m.path, replay: m.replay },
  };
}

interface Entry {
  version: string; // the store's version of the page (diskVersion)
  bytes: number;
  at: number;
}

export interface Loaded {
  pages: [string, KeptPage][]; // least recently rendered first; `synced` is the store's version (diskVersion)
  current: string | null; // the data version current when the previous process last wrote versions.json
  superseded: [string, number][];
  dropped: number; // files deleted: corrupt, partial, misplaced, not persistable, another build's, over the budget
}

export interface DiskOptions {
  dir: string;
  maxBytes: number;
  build: string; // this build (.next/BUILD_ID)
  log?: (line: string) => void;
}

/** The kept pages' directory. `open` (at start) before anything else; every other call does nothing until it succeeded. */
export class PageDisk {
  readonly dir: string;
  readonly pagesDir: string;
  readonly index = new Map<string, Entry>(); // file name -> what it holds
  total = 0; // bytes of the files in `index`
  private ok = false;
  private buildWritten = false;
  private current: string | null = null; // as last written to versions.json
  private superseded: [string, number][] = [];
  private readonly chains = new Map<string, Promise<void>>();
  private readonly o: DiskOptions;
  private readonly log: (line: string) => void;

  constructor(o: DiskOptions) {
    this.o = o;
    this.dir = path.resolve(o.dir);
    this.pagesDir = path.join(this.dir, "pages");
    this.log = o.log ?? ((l) => console.log(l));
  }

  get enabled(): boolean {
    return this.ok;
  }

  /** Make the directories, readable by this user only; false (persistence off, logged) when that fails. */
  open(): boolean {
    try {
      for (const d of [this.dir, this.pagesDir]) {
        fs.mkdirSync(d, { recursive: true, mode: 0o700 });
        fs.chmodSync(d, 0o700);
      }
      fs.accessSync(this.pagesDir, fs.constants.W_OK | fs.constants.R_OK);
      this.ok = true;
    } catch (e) {
      this.log(`page cache: ${this.dir} not usable, pages are kept in memory only: ${(e as Error).message}`);
      this.ok = false;
    }
    return this.ok;
  }

  /** Read every kept page back (synchronously, at start, before the server answers), deleting what is not a valid page. */
  load(): Loaded {
    const out: Loaded = { pages: [], current: null, superseded: [], dropped: 0 };
    if (!this.ok) return out;
    const versions = this.readVersions();
    out.current = this.current = versions.current;
    out.superseded = this.superseded = versions.superseded;
    const prevBuild = this.readBuildId() ?? versions.build;
    if (prevBuild !== null && prevBuild !== this.o.build) {
      // Another build rendered these pages (a deploy): unlink them directly without reading or hashing them.
      for (const name of fs.readdirSync(this.pagesDir)) {
        out.dropped++;
        fs.rmSync(path.join(this.pagesDir, name), { force: true, recursive: true });
      }
      this.total = 0;
      this.writeBuildIdSync();
      return out;
    }
    const found: { name: string; key: string; page: KeptPage; size: number }[] = [];
    for (const name of fs.readdirSync(this.pagesDir)) {
      const file = path.join(this.pagesDir, name);
      let ok = false;
      try {
        if (PAGE_FILE.test(name)) {
          const buf = fs.readFileSync(file);
          const d = deserialize(buf, name);
          // Another build's page is never served (its assets, Server Function ids and RSC payload are that build's).
          if (d && d.build === this.o.build && persistable(d.page)) {
            const page: KeptPage = { ...d.page, bytes: pageBytes(d.page.body.length, d.page.url, d.page.headers, d.page.replay) };
            found.push({ name, key: d.key, page, size: buf.length });
            ok = true;
          }
        }
      } catch {
        // unreadable: deleted below
      }
      if (!ok) {
        out.dropped++;
        fs.rmSync(file, { force: true, recursive: true });
      }
    }
    found.sort((a, b) => a.page.at - b.page.at);
    // The byte budget: the most recently rendered pages stay.
    let total = found.reduce((n, f) => n + f.size, 0);
    while (total > this.o.maxBytes && found.length) {
      const f = found.shift()!;
      total -= f.size;
      out.dropped++;
      fs.rmSync(path.join(this.pagesDir, f.name), { force: true });
    }
    for (const f of found) {
      this.index.set(f.name, { version: f.page.synced, bytes: f.size, at: f.page.at });
      out.pages.push([f.key, f.page]);
    }
    this.total = total;
    this.writeBuildIdSync();
    return out;
  }

  private readBuildId(): string | null {
    const file = path.join(this.dir, BUILD_FILE);
    try {
      const id = fs.readFileSync(file, "utf8").trim();
      return id || null;
    } catch {
      return null;
    }
  }

  private writeBuildIdSync(): void {
    if (!this.ok || this.buildWritten) return;
    const tmp = path.join(this.dir, `.${BUILD_FILE}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      fs.writeFileSync(tmp, `${this.o.build}\n`, { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, path.join(this.dir, BUILD_FILE));
      this.buildWritten = true;
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      this.log(`page cache: disk: ${(e as Error).message}`);
    }
  }

  private readVersions(): { current: string | null; superseded: [string, number][]; build: string | null } {
    const file = path.join(this.dir, "versions.json");
    try {
      const v = JSON.parse(fs.readFileSync(file, "utf8")) as { current?: unknown; superseded?: unknown; build?: unknown };
      const current = isStr(v.current) ? v.current : null;
      const superseded = Array.isArray(v.superseded) ? v.superseded.filter((e): e is [string, number] => Array.isArray(e) && isStr(e[0]) && Number.isFinite(e[1])) : [];
      const build = isStr(v.build) && v.build ? v.build : null;
      return { current, superseded, build };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") fs.rmSync(file, { force: true });
      return { current: null, superseded: [], build: null };
    }
  }

  /** Run `op` after every earlier operation on the same file; errors are logged, never thrown. */
  private enqueue(name: string, op: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(name) ?? Promise.resolve()).then(op).catch((e) => this.log(`page cache: disk: ${(e as Error).message}`));
    this.chains.set(name, next);
    void next.then(() => {
      if (this.chains.get(name) === next) this.chains.delete(name);
    });
    return next;
  }

  /** Write `buf` to `name` in `dir` atomically: a temporary file (0600) renamed into place. */
  private atomicWrite(dir: string, name: string, buf: Buffer | string): Promise<void> {
    return this.enqueue(name, async () => {
      const tmp = path.join(dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`);
      try {
        await fsp.writeFile(tmp, buf, { mode: 0o600, flag: "wx" });
        await fsp.rename(tmp, path.join(dir, name));
      } catch (e) {
        await fsp.rm(tmp, { force: true });
        throw e;
      }
    });
  }

  /** Keep a page on disk (the store just kept it in memory). A page that is not `persistable` is never written. */
  write(key: string, page: KeptPage): void {
    if (!this.ok) return;
    if (!this.buildWritten) this.writeBuildIdSync();
    const name = fileName(key);
    if (!persistable(page)) {
      this.remove(key);
      return;
    }
    const buf = serialize(key, page, this.o.build);
    if (buf.length > this.o.maxBytes) {
      void this.unlink(name); // an older copy under this key must not outlive the page memory now holds
      return;
    }
    this.forget(name);
    this.index.set(name, { version: page.synced, bytes: buf.length, at: page.at });
    this.total += buf.length;
    void this.atomicWrite(this.pagesDir, name, buf);
    // The budget on disk, oldest first (memory evicts by the same budget, so this is rarely needed).
    while (this.total > this.o.maxBytes) {
      let oldest: string | null = null;
      let at = Infinity;
      for (const [n, e] of this.index) if (e.at < at) [oldest, at] = [n, e.at];
      if (oldest === null || oldest === name) break;
      this.unlink(oldest);
    }
  }

  /** Delete a page's file (it left the store). */
  remove(key: string): void {
    if (this.ok) this.unlink(fileName(key));
  }

  private forget(name: string): void {
    const e = this.index.get(name);
    if (!e) return;
    this.index.delete(name);
    this.total -= e.bytes;
  }

  private unlink(name: string): Promise<void> {
    this.forget(name);
    return this.enqueue(name, () => fsp.rm(path.join(this.pagesDir, name), { force: true }));
  }

  /** Delete every kept page file. */
  async clear(): Promise<void> {
    if (!this.ok) return;
    await this.idle();
    this.index.clear();
    this.total = 0;
    for (const name of await fsp.readdir(this.pagesDir)) await fsp.rm(path.join(this.pagesDir, name), { force: true, recursive: true });
  }

  /** Remember the current data version and when the older ones were replaced (lib/page-store.ts superseded). */
  saveVersions(current: string | null, superseded: Iterable<[string, number]>): Promise<void> {
    this.current = current;
    this.superseded = [...superseded];
    return this.writeVersions();
  }

  private writeVersions(): Promise<void> {
    if (!this.ok) return Promise.resolve();
    if (!this.buildWritten) this.writeBuildIdSync();
    return this.atomicWrite(this.dir, "versions.json", JSON.stringify({ build: this.o.build, current: this.current, superseded: this.superseded }));
  }

  /** Resolves when every queued write and deletion is done. */
  async idle(): Promise<void> {
    while (this.chains.size) await Promise.all([...this.chains.values()]);
  }
}
