// The only module that talks to the meta database: per-format read-only SQLite files
// (`premodern.sqlite`, `oldschool.sqlite`) built by the refresh job and synced from Tigris S3
// (lib/meta-sync.ts). Queries execute in a small worker_threads pool so SQLite never blocks the
// Node.js HTTP event loop, while letting Linux's OS page cache hold the DB files once in RAM.
import { existsSync, statSync } from "node:fs";
import { appendFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { FORMATS, GAME_FORMATS, type GameFormat } from "./formats";
import { s3Configured, syncFromS3 } from "./meta-sync";
import { currentFormat } from "./mode"; // mode.ts imports availableFormats back; both only at call time
import { processSingleton } from "./process-singleton";
import { clearStore, newStore, sameLimits, storeGet, storePut, type Limits, type ResultStore } from "./result-lru";

/** A SQLite query parameter (`?` placeholders). lib/queries/sql.ts re-exports it for the query modules. */
export type Param = string | number | null;

const DEFAULT_META_DIR = "/data/meta";

/** Directory holding `<format>.sqlite` files. */
export function metaDir(): string {
  if (process.env.META_DIR) return process.env.META_DIR;
  if (existsSync(DEFAULT_META_DIR)) return DEFAULT_META_DIR;
  const local = path.resolve(process.cwd(), "../data/meta");
  if (existsSync(local)) return local;
  return DEFAULT_META_DIR;
}

function formatPath(dir: string, fmt: GameFormat): string {
  return path.join(dir, `${fmt}.sqlite`);
}

/** Total bytes on disk of the existing `<format>.sqlite` files in `metaDir()`. */
export function metaDiskBytes(): number {
  const dir = metaDir();
  let total = 0;
  for (const fmt of GAME_FORMATS) {
    try {
      total += statSync(formatPath(dir, fmt)).size;
    } catch {
      // missing format file counts as 0
    }
  }
  return total;
}

function statStamp(filePath: string): string | null {
  try {
    const st = statSync(filePath);
    return `${st.dev}:${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

// --- SQLite worker_threads pool ---------------------------------------------------------------
// Running DatabaseSync inside dedicated worker threads keeps the main Node.js event loop 100%
// non-blocking (cached page hits, RSC responses, and /api/health answer in ~1 ms even during heavy
// custom-filtered queries) and uses both vCPUs on shared-cpu-2x.
const POOL_SIZE = Math.max(1, Math.min(8, Number(process.env.SQLITE_WORKERS) || 4));
const MAX_WAITING = Math.max(1, Number(process.env.DB_MAX_WAITING) || 30);
const MAX_WAIT_MS = Math.max(1_000, Number(process.env.DB_MAX_WAIT_MS) || 15_000);
const QUERY_TIMEOUT_MS = Math.max(1_000, Number(process.env.DB_QUERY_TIMEOUT_MS) || 20_000);
// Thresholds for dbBusy(): a single page render fans out 4-8 fast queries via Promise.all, so
// brief (<250 ms) in-flight work or a shallow (<POOL_SIZE) transient queue is normal traffic, not
// saturation that should shed real users' filtered views with 503.
const BUSY_RUN_MS = 250;
const BUSY_WAIT_MS = 300;

const WORKER_SCRIPT = `
const { parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");

const regexCache = new Map();
function compileRegex(pat) {
  let re = regexCache.get(pat);
  if (!re) {
    if (regexCache.size > 256) regexCache.clear();
    re = new RegExp(pat, "i");
    regexCache.set(pat, re);
  }
  return re;
}

function nameKey(name) {
  return String(name).toLowerCase().replaceAll("\\u00e6", "ae").replaceAll("\\u2019", "'").replaceAll("\\u2018", "'").trim();
}

// Per-format handle + prepared-statement cache, reopened automatically when filePath or stamp changes.
const handles = Object.create(null);

function openFormat(fmt, filePath, stamp) {
  const cur = handles[fmt];
  if (cur && cur.filePath === filePath && cur.stamp === stamp) return cur;
  if (cur) {
    try { cur.db.close(); } catch {}
    delete handles[fmt];
  }
  const db = new DatabaseSync(filePath, { readOnly: true });
  for (const pragma of [
    "PRAGMA query_only = ON",
    "PRAGMA temp_store = MEMORY",
    "PRAGMA cache_size = -3000",
    "PRAGMA mmap_size = 0",
  ]) {
    try { db.exec(pragma); } catch {}
  }
  db.function("regexp", { deterministic: true }, (pat, val) => {
    if (pat == null || val == null) return 0;
    return compileRegex(String(pat)).test(String(val)) ? 1 : 0;
  });
  db.function("name_key", { deterministic: true }, (val) => {
    if (val == null) return "";
    return nameKey(val);
  });
  const entry = { filePath, stamp, db, stmts: new Map() };
  handles[fmt] = entry;
  return entry;
}

function getStmt(entry, sql) {
  let stmt = entry.stmts.get(sql);
  if (stmt) {
    entry.stmts.delete(sql);
    entry.stmts.set(sql, stmt);
    return stmt;
  }
  if (entry.stmts.size >= 256) {
    const first = entry.stmts.keys().next().value;
    entry.stmts.delete(first);
  }
  stmt = entry.db.prepare(sql);
  entry.stmts.set(sql, stmt);
  return stmt;
}

parentPort.on("message", (msg) => {
  const { id, fmt, filePath, stamp, sql, params } = msg;
  let entry;
  try {
    entry = openFormat(fmt, filePath, stamp);
  } catch (err) {
    parentPort.postMessage({
      id,
      stage: "connect",
      error: err && err.message ? err.message : String(err),
      code: err && (err.code || err.errcode) ? String(err.code || err.errcode) : undefined,
    });
    return;
  }
  try {
    const raw = getStmt(entry, sql).all(...params);
    const rows = raw.map((r) => ({ ...r }));
    parentPort.postMessage({ id, rows });
  } catch (err) {
    parentPort.postMessage({
      id,
      stage: "query",
      error: err && err.message ? err.message : String(err),
      code: err && (err.code || err.errcode) ? String(err.code || err.errcode) : undefined,
    });
  }
});
`;

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  startedAt: number;
  current: QueuedJob | null;
  runTimer: ReturnType<typeof setTimeout> | null;
}

interface QueuedJob {
  id: number;
  fmt: GameFormat;
  filePath: string;
  stamp: string;
  sql: string;
  params: Param[];
  enqueuedAt: number;
  resolve: (rows: Record<string, unknown>[]) => void;
  reject: (err: Error & { code?: string; stage?: "connect" | "query" }) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface HandleState {
  dir: string | null;
  premodernStamp: string | null;
  oldschoolStamp: string | null;
  freshInflight: Promise<void> | null;
  bgSyncInflight: Promise<void> | null;
  workers: WorkerSlot[];
  queue: QueuedJob[];
  nextId: number;
}

const state = processSingleton<HandleState>("sqliteHandles", () => ({
  dir: null,
  premodernStamp: null,
  oldschoolStamp: null,
  freshInflight: null,
  bgSyncInflight: null,
  workers: [],
  queue: [],
  nextId: 1,
}));
state.workers ??= [];
state.queue ??= [];
state.nextId ??= 1;

function spawnSlot(): WorkerSlot {
  const worker = new Worker(WORKER_SCRIPT, { eval: true });
  worker.unref(); // idle workers never keep test processes alive
  const slot: WorkerSlot = { worker, busy: false, startedAt: 0, current: null, runTimer: null };

  worker.on("message", (msg: { id: number; rows?: Record<string, unknown>[]; error?: string; code?: string; stage?: "connect" | "query" }) => {
    const job = slot.current;
    if (!job || job.id !== msg.id) return;
    if (slot.runTimer) {
      clearTimeout(slot.runTimer);
      slot.runTimer = null;
    }
    slot.current = null;
    slot.busy = false;
    slot.startedAt = 0;
    if (msg.error !== undefined) {
      const err = Object.assign(new Error(msg.error), { code: msg.code, stage: msg.stage });
      job.reject(err);
    } else {
      job.resolve(msg.rows ?? []);
    }
    drainQueue();
  });

  const handleFatal = (err: Error) => {
    if (slot.runTimer) {
      clearTimeout(slot.runTimer);
      slot.runTimer = null;
    }
    const idx = state.workers.indexOf(slot);
    if (idx >= 0) state.workers.splice(idx, 1);
    if (slot.current) {
      const job = slot.current;
      slot.current = null;
      slot.busy = false;
      slot.startedAt = 0;
      job.reject(err);
    }
    drainQueue();
  };

  worker.on("error", handleFatal);
  worker.on("exit", (code) => {
    if (slot.current) handleFatal(new Error(`sqlite worker exited (${code})`));
    else {
      if (slot.runTimer) {
        clearTimeout(slot.runTimer);
        slot.runTimer = null;
      }
      const idx = state.workers.indexOf(slot);
      if (idx >= 0) state.workers.splice(idx, 1);
    }
  });

  state.workers.push(slot);
  return slot;
}

function dispatch(slot: WorkerSlot, job: QueuedJob): void {
  if (job.timer) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  slot.busy = true;
  slot.startedAt = Date.now();
  slot.current = job;
  slot.runTimer = setTimeout(() => {
    if (slot.current !== job) return;
    slot.runTimer = null;
    slot.current = null;
    slot.busy = false;
    slot.startedAt = 0;
    const idx = state.workers.indexOf(slot);
    if (idx >= 0) state.workers.splice(idx, 1);
    void slot.worker.terminate();
    const err = Object.assign(new Error(`query timed out after ${QUERY_TIMEOUT_MS} ms`), { code: "57014", stage: "query" as const });
    job.reject(err);
    if (state.queue.length > 0) drainQueue();
  }, QUERY_TIMEOUT_MS);
  slot.worker.ref();
  slot.worker.postMessage({
    id: job.id,
    fmt: job.fmt,
    filePath: job.filePath,
    stamp: job.stamp,
    sql: job.sql,
    params: job.params,
  });
}

function drainQueue(): void {
  while (state.queue.length > 0) {
    let slot = state.workers.find((s) => !s.busy);
    if (!slot && state.workers.length < POOL_SIZE) slot = spawnSlot();
    if (!slot) break;
    const job = state.queue.shift()!;
    dispatch(slot, job);
  }
  // Unref idle workers so CLI tools and node --test exit cleanly as soon as queries finish.
  for (const s of state.workers) {
    if (!s.busy) s.worker.unref();
  }
}

function runInWorker(fmt: GameFormat, filePath: string, stamp: string, sql: string, params: Param[]): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const idle = state.workers.find((s) => !s.busy) ?? (state.workers.length < POOL_SIZE ? spawnSlot() : undefined);
    const job: QueuedJob = { id: state.nextId++, fmt, filePath, stamp, sql, params, enqueuedAt: Date.now(), resolve, reject, timer: null };
    if (idle) {
      dispatch(idle, job);
      return;
    }
    if (state.queue.length >= MAX_WAITING) {
      reject(new DatabaseBusy(`queue full (${state.queue.length} waiting)`));
      return;
    }
    job.timer = setTimeout(() => {
      const idx = state.queue.indexOf(job);
      if (idx >= 0) {
        state.queue.splice(idx, 1);
        reject(new DatabaseBusy(`waited ${MAX_WAIT_MS} ms`));
      }
    }, MAX_WAIT_MS);
    state.queue.push(job);
  });
}

// Result cache. The data only changes when the refresh job publishes new SQLite files, so results
// are kept until `sync_info.synced_at` or the file inode/mtime changes (checked at most once a
// minute on disk, once every 5 minutes against S3) or for 6 hours. Bounded by rows held in two
// tiers (lib/result-lru.ts).
// Small-tier only: local read-only SQLite sits in Linux OS page cache (~1 ms reads), so holding big
// multi-thousand-row results in V8 old-space bloats heap without saving network latency.
const LIMITS: Limits = { smallRows: 2_000, smallCost: 10_000, bigCost: 0, maxResult: 2_000 };
const CACHE_TTL_MS = 6 * 3600_000;
const CHECK_MS = 60_000;
const S3_CHECK_MS = 5 * 60_000;

interface CacheState {
  store: ResultStore; // with the queries in flight, and the generation (one per data version seen)
  synced: string | null;
  manifestVersion: string | null;
  checkedAt: number;
  s3CheckedAt: number;
  formats: GameFormat[] | null; // formats whose SQLite file exists; re-read after each data load
  errors: number; // failed queries since the server started (lib/page-cache.ts keeps no page rendered meanwhile)
}

const cache = processSingleton<CacheState>("premodernCache", () => ({
  store: newStore(LIMITS),
  synced: null,
  manifestVersion: null,
  checkedAt: 0,
  s3CheckedAt: 0,
  formats: null,
  errors: 0,
}));
cache.errors ??= 0;
cache.s3CheckedAt ??= 0;
if (!sameLimits(cache.store, LIMITS)) cache.store = newStore(LIMITS, (cache.store?.generation ?? 0) + 1);
for (const legacy of ["entries", "rows", "inflight", "schemas"]) delete (cache as unknown as Record<string, unknown>)[legacy];

function terminateWorkers() {
  for (const job of state.queue.splice(0)) {
    if (job.timer) clearTimeout(job.timer);
    job.reject(new Error("database closed"));
  }
  for (const slot of state.workers.splice(0)) {
    if (slot.runTimer) {
      clearTimeout(slot.runTimer);
      slot.runTimer = null;
    }
    slot.busy = false;
    slot.startedAt = 0;
    slot.current = null;
    void slot.worker.terminate();
  }
}

/** Close all open SQLite worker handles and reset cached metadata (for tests and shutdown). */
export function closeAll(): void {
  terminateWorkers();
  state.dir = null;
  state.premodernStamp = null;
  state.oldschoolStamp = null;
  cache.checkedAt = 0;
  cache.s3CheckedAt = 0;
  cache.formats = null;
  cache.synced = null;
  cache.manifestVersion = null;
  clearStore(cache.store);
}

/** Re-read the data version at the next query, whatever the time since the last check (tests). */
export function forceDataCheck(): void {
  cache.checkedAt = 0;
  cache.s3CheckedAt = 0;
}

function readSyncedAt(premodernPath: string): string | null | undefined {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(premodernPath, { readOnly: true });
    const rows = db.prepare("SELECT synced_at AS s FROM sync_info LIMIT 1").all() as { s?: unknown }[];
    return rows[0]?.s != null ? String(rows[0].s) : null;
  } catch {
    return undefined;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

function reconcileDisk(dir: string): void {
  const premodernPath = formatPath(dir, "premodern");
  const stamp = statStamp(premodernPath);
  if (!stamp) return;

  const osStamp = statStamp(formatPath(dir, "oldschool"));
  const swapped = dir !== state.dir || stamp !== state.premodernStamp;
  const osSwapped = osStamp !== state.oldschoolStamp;
  if (swapped) {
    state.dir = dir;
    state.premodernStamp = stamp;
  }
  state.oldschoolStamp = osStamp;

  // Only open premodern.sqlite on the main thread when the file itself has swapped;
  // when stamp is unchanged, sync_info.synced_at cannot have changed.
  if (swapped) {
    const synced = readSyncedAt(premodernPath);
    if (synced !== undefined) cache.synced = synced;
    cache.formats = null;
    clearStore(cache.store);
  } else if (osSwapped) {
    cache.formats = null;
    clearStore(cache.store);
  }
}

async function checkFresh(): Promise<void> {
  const dir = metaDir();
  const needOpen = !state.premodernStamp || state.dir !== dir;
  if (!needOpen && Date.now() - cache.checkedAt < CHECK_MS) return;
  if (state.freshInflight) return state.freshInflight;

  const premodernPath = formatPath(dir, "premodern");
  const hadLocal = existsSync(premodernPath);
  if (hadLocal) {
    // Open/reconcile local SQLite metadata first (<1 ms) so restarts and periodic checks never block
    // requests waiting on S3, and seed manifestVersion from sync_info to skip redundant downloads.
    reconcileDisk(dir);
    if (!cache.manifestVersion && cache.synced) cache.manifestVersion = cache.synced;
    const now = Date.now();
    cache.checkedAt = now;
    if (s3Configured() && !state.bgSyncInflight && now - cache.s3CheckedAt >= S3_CHECK_MS) {
      cache.s3CheckedAt = now;
      const bg = syncFromS3(dir, cache.manifestVersion)
        .then((res) => {
          if (res.version) cache.manifestVersion = res.version;
          if (res.updated) reconcileDisk(dir);
        })
        .catch(() => {})
        .finally(() => {
          if (state.bgSyncInflight === bg) state.bgSyncInflight = null;
        });
      state.bgSyncInflight = bg;
    }
    return;
  }

  const run = (async () => {
    const now = Date.now();
    cache.checkedAt = now;
    cache.s3CheckedAt = now;
    if (s3Configured()) {
      try {
        const res = await syncFromS3(dir, cache.manifestVersion);
        if (res.version) cache.manifestVersion = res.version;
      } catch (err) {
        cache.checkedAt = 0; // retry immediately on cold-start failure
        cache.s3CheckedAt = 0;
        throw err;
      }
    }
    reconcileDisk(dir);
  })();

  state.freshInflight = run;
  try {
    await run;
  } finally {
    if (state.freshInflight === run) state.freshInflight = null;
  }
}

function targetFor(fmt: GameFormat): { filePath: string; stamp: string } {
  const dir = metaDir();
  if (state.dir !== dir) reconcileDisk(dir);
  const filePath = formatPath(dir, fmt);
  const cached = fmt === "premodern" ? state.premodernStamp : state.oldschoolStamp;
  const stamp = cached ?? statStamp(filePath) ?? "missing";
  return { filePath, stamp };
}

/**
 * The formats whose SQLite database exists on disk (`premodern`, `oldschool`), checked once per
 * data load. A deployment with only Premodern hides the format switch and answers Old School
 * requests with Premodern (lib/mode.ts). Unknown (error): every format, so nothing is hidden by accident.
 */
export async function availableFormats(): Promise<GameFormat[]> {
  const every = FORMATS.map((f) => f.key);
  try {
    await checkFresh();
    if (!cache.formats) {
      const dir = metaDir();
      cache.formats = every.filter((k) => existsSync(formatPath(dir, k)));
    }
    return cache.formats;
  } catch (err) {
    console.error("meta formats:", (err as Error).message);
    return every;
  }
}

export function dbBusy(): { running: number; waiting: number; max: number } {
  const now = Date.now();
  let slowRunning = 0;
  for (const s of state.workers) {
    if (s.busy && s.startedAt > 0 && now - s.startedAt >= BUSY_RUN_MS) slowRunning++;
  }
  let staleWaiting = 0;
  for (const q of state.queue) {
    if (now - q.enqueuedAt >= BUSY_WAIT_MS) staleWaiting++;
  }
  const waiting = Math.max(staleWaiting, Math.max(0, state.queue.length - POOL_SIZE));
  return { running: slowRunning, waiting, max: POOL_SIZE };
}

export class DatabaseBusy extends Error {
  constructor(why: string) {
    super(`database busy: ${why}`);
  }
}

const SLOW_MS = Number(process.env.DB_SLOW_MS) || 1_000;
const SLOW_LOG = "/tmp/slow-queries.log";

async function logSlow(ms: number, sql: string, params: Param[], rows: number | null, error: string | null) {
  const line = JSON.stringify({
    at: new Date().toISOString(),
    ms,
    rows,
    error,
    sql: sql.replace(/\s+/g, " ").slice(0, 600),
    params: JSON.stringify(params).slice(0, 200),
  });
  console.log(`slow query ${ms} ms${error ? ` (${error})` : ""}: ${sql.replace(/\s+/g, " ").slice(0, 160)}`);
  try {
    const size = await stat(SLOW_LOG)
      .then((s) => s.size)
      .catch(() => 0);
    if (size > 1_000_000) await rename(SLOW_LOG, `${SLOW_LOG}.1`).catch(() => null);
    await appendFile(SLOW_LOG, `${line}\n`);
  } catch {
    // logging never fails a query
  }
}

async function query(fmt: GameFormat, sql: string, params: Param[]): Promise<Record<string, unknown>[]> {
  const started = Date.now();
  const { filePath, stamp } = targetFor(fmt);
  try {
    const rows = await runInWorker(fmt, filePath, stamp, sql, params);
    const ms = Date.now() - started;
    if (ms >= SLOW_MS) void logSlow(ms, sql, params, rows.length, null);
    return rows;
  } catch (err) {
    cache.errors++;
    const ms = Date.now() - started;
    if (ms >= SLOW_MS) void logSlow(ms, sql, params, null, (err as Error).message);
    throw err;
  }
}

/**
 * The data load the caches hold (`sync_info.synced_at`, re-read at most once a minute; null
 * until premodern.sqlite has answered once) and how many queries have failed so far.
 */
export async function dataVersion(): Promise<{ synced: string | null; generation: number; errors: number }> {
  await checkFresh();
  return { synced: cache.synced, generation: cache.store.generation, errors: cache.errors };
}

export function queryErrors(): number {
  return cache.errors;
}

// Values kept for one data version, outside the result cache (never evicted): lib/queries/site-meta.ts's facts.
const versioned = processSingleton<{ generation: number; values: Map<string, Promise<unknown>> }>("versioned", () => ({
  generation: -1,
  values: new Map(),
}));

/**
 * `load()`'s result, kept in memory until the data version changes (checked at most once a minute).
 * A failed load is not kept.
 */
export async function perDataVersion<T>(key: string, load: () => Promise<T>): Promise<T> {
  await checkFresh();
  const generation = cache.store.generation;
  if (versioned.generation !== generation) {
    versioned.generation = generation;
    versioned.values = new Map();
  }
  const values = versioned.values;
  let p = values.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    values.set(key, p);
    p.catch(() => {
      if (values.get(key) === p) values.delete(key);
    });
  }
  return p;
}

/** Rows of a query against the request's format, cached; see `allIn`. */
export async function all<T = Record<string, unknown>>(sql: string, params: Param[] = []): Promise<T[]> {
  return allIn<T>(await currentFormat(), sql, params);
}

/**
 * `all` against a given format's SQLite database, whatever the request's format: for the sitemap
 * (both formats) and the archetype page's cross-format lookup. Everything else goes through `all`.
 */
export async function allIn<T = Record<string, unknown>>(fmt: GameFormat, sql: string, params: Param[] = []): Promise<T[]> {
  await checkFresh();
  const key = `${fmt}\u0000${sql}\u0000${JSON.stringify(params)}`;
  const store = cache.store;
  const hit = storeGet(store, key, Date.now(), CACHE_TTL_MS);
  if (hit) return hit.slice() as T[]; // a copy: callers may sort it
  const pending = store.inflight.get(key);
  if (pending) return (await pending).slice() as T[];
  const generation = store.generation;
  const p = query(fmt, sql, params);
  store.inflight.set(key, p);
  try {
    const rows = await p;
    storePut(store, key, rows, Date.now(), generation);
    return rows.slice() as T[];
  } finally {
    if (store.inflight.get(key) === p) store.inflight.delete(key);
  }
}

/** Rows of a query against a given format's SQLite database, not cached. */
export async function allInUncached<T = Record<string, unknown>>(fmt: GameFormat, sql: string, params: Param[] = []): Promise<T[]> {
  await checkFresh();
  return (await query(fmt, sql, params)) as T[];
}

/** Rows of a query against the request's format, not cached. */
export async function allUncached<T = Record<string, unknown>>(sql: string, params: Param[] = []): Promise<T[]> {
  return allInUncached<T>(await currentFormat(), sql, params);
}

export async function get<T = Record<string, unknown>>(sql: string, params: Param[] = []): Promise<T | undefined> {
  return (await all<T>(sql, params))[0];
}

/** Uncached check on premodern.sqlite, for the health check. */
export async function ping(): Promise<void> {
  await checkFresh();
  const { filePath, stamp } = targetFor("premodern");
  await runInWorker("premodern", filePath, stamp, "SELECT 1", []);
}

/** A failed probe: where it failed (opening or the query) and the driver's error, for the log only. */
export class ProbeFailed extends Error {
  readonly stage: "connect" | "query";
  readonly cause: unknown;
  constructor(stage: "connect" | "query", cause: unknown) {
    super(`probe ${stage}: ${(cause as Error)?.message ?? String(cause)}`);
    this.stage = stage;
    this.cause = cause;
  }
}

/**
 * The time in ms of one query on `premodern.sqlite`, uncached (lib/queries/meta.ts rangeTotalsTimed,
 * run by lib/health.ts in the background once a minute). Throws ProbeFailed on open/FS/SQLite error
 * or if elapsed time exceeds `timeoutMs`.
 */
export async function timedProbe(sql: string, params: Param[] = [], timeoutMs = 6_000): Promise<number> {
  let target: { filePath: string; stamp: string };
  try {
    await checkFresh();
    target = targetFor("premodern");
    if (target.stamp === "missing") throw new Error(`missing ${target.filePath}`);
  } catch (err) {
    throw new ProbeFailed("connect", err);
  }
  const t0 = Date.now();
  try {
    await runInWorker("premodern", target.filePath, target.stamp, sql, params);
  } catch (err) {
    const stage = (err as { stage?: "connect" | "query" })?.stage === "connect" ? "connect" : "query";
    throw new ProbeFailed(stage, err);
  }
  const ms = Date.now() - t0;
  if (ms > timeoutMs) {
    throw new ProbeFailed("query", Object.assign(new Error(`probe exceeded ${timeoutMs} ms (${ms} ms)`), { code: "57014" }));
  }
  return ms;
}
