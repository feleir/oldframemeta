// The site's self-check, shared by /api/health (Fly's health check) and the heartbeat that pings
// healthchecks.io (lib/heartbeat.ts). It looks for the ways this deployment runs out of something:
// SQLite meta database missing/unreadable, data not refreshed (the weekly job died), deck results
// not coming in (the newest event per format and source too old while daily price loads keep
// synced_at fresh), the machine short of memory, the meta volume filling up. The thresholds live in
// lib/health-rules.ts (unit-tested).
//
// It also looks at what visitors get (21 Nov 2026: pages answered 500 and 503 "Busy" for over an hour while the
// database still answered `SELECT 1`): the share of page views answered 5xx or given up on, and the median uncached
// render, over the last 5 minutes (lib/pageviews.ts pageAnswers, lib/page-health.ts), and the time of one real query
// on a summary table, run in the background once a minute (startHealthProbe).
//
// Fly's check (web/fly.toml) gives /api/health 5 s, and a failed check routes away from the only machine. So the
// self-check never waits on the timed query (it reads its last result), and every database fact has a time budget:
// the ping CHECK_PING_MS (past it the database counts as unreachable, as Fly would find anyway), the cached facts
// CHECK_FACTS_MS (past it they are unknown, which is not a failure). They run side by side, so the check answers
// within about 3 s however slow the database is.
import { existsSync, statfsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { availableFormats, metaDir, metaDiskBytes, ping, ProbeFailed } from "./db";
import { evaluate, LIMITS, probeFailure, probeNow, within, type Facts, type TimedQuery } from "./health-rules";
import { s3Configured } from "./meta-sync";
import { pageAnswers } from "./pageviews";
import { processSingleton } from "./process-singleton";
import { newestEvents, rangeTotalsTimed, syncedAt } from "./queries";

export { LIMITS, evaluate, pageHealthDetail, pageHealthJson, pageReasons, type Facts } from "./health-rules";

const CHECK_PING_MS = 3_000;
const CHECK_FACTS_MS = 2_000;

// The timed query: once a minute in the background, one at a time, via lib/db.ts timedProbe (so it
// runs whether or not visitors' queries wait in the gate, and adds one cheap query a minute). A timeout stops it at
// twice the limit, so a slow one still gets its time and none runs on for long.
const PROBE_EVERY_MS = 60_000;
const PROBE_FIRST_MS = 15_000;
const probe = processSingleton("healthProbe", () => ({
  last: null as TimedQuery | null,
  runningSince: null as number | null,
  timer: null as ReturnType<typeof setInterval> | null,
}));

async function runProbe(limitMs: number): Promise<void> {
  if (probe.runningSince !== null) return;
  probe.runningSince = Date.now();
  try {
    const ms = await rangeTotalsTimed(2 * limitMs);
    probe.last = { status: ms > limitMs ? "slow" : "ok", ms };
  } catch (e) {
    // The driver's or SQLite's own text goes to the log only; the check reports the fixed vocabulary.
    console.error("health: timed query:", (e as Error).message);
    probe.last = e instanceof ProbeFailed ? probeFailure(e.stage, e.cause) : probeFailure("query", null);
  } finally {
    probe.runningSince = null;
  }
}

/** Start the timed query's background runs (instrumentation.ts), once per server; nothing without a meta database. */
export function startHealthProbe() {
  const limits = LIMITS.pages;
  if (!limits || (!existsSync(path.join(metaDir(), "premodern.sqlite")) && !s3Configured()) || probe.timer) return;
  setTimeout(() => void runProbe(limits.maxQueryMs), PROBE_FIRST_MS).unref();
  probe.timer = setInterval(() => void runProbe(limits.maxQueryMs), PROBE_EVERY_MS);
  probe.timer.unref();
}

// Fallback volume capacity for the local SQLite meta files (default 2 GB) when statfsSync is unavailable.
const DB_VOLUME_MB = Number(process.env.META_VOLUME_MB || process.env.DB_VOLUME_MB) || 2048;

/** Real filesystem usage fraction (0..1) of the volume holding `dir`, falling back to SQLite file bytes / META_VOLUME_MB. */
function volumeUsageShare(dir: string, fallbackBytes: number): number | null {
  try {
    const st = statfsSync(dir);
    if (st.blocks > 0) {
      const share = (st.blocks - st.bavail) / st.blocks;
      if (Number.isFinite(share) && share >= 0) return Math.min(1, share);
    }
  } catch {
    // fall back below when statfsSync fails or the directory does not exist yet
  }
  return fallbackBytes > 0 ? fallbackBytes / (DB_VOLUME_MB * 1024 * 1024) : null;
}

async function memoryAvailable(): Promise<number | null> {
  try {
    const m = await readFile("/proc/meminfo", "utf8");
    const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(m)?.[1]);
    const share = kb("MemAvailable") / kb("MemTotal");
    return Number.isFinite(share) ? share : null;
  } catch {
    return null;
  }
}

/** Gather the facts and evaluate them, within about CHECK_PING_MS. Never throws. */
export async function selfCheck(): Promise<{ ok: boolean; reasons: string[]; facts: Facts }> {
  const [db, synced, newest, memory] = await Promise.all([
    within(ping().then(() => true), CHECK_PING_MS, false),
    within(syncedAt(), CHECK_FACTS_MS, null),
    within(
      availableFormats().then((fs) => Promise.all(fs.map((f) => newestEvents(f)))).then((r) => r.flat()),
      CHECK_FACTS_MS,
      null,
    ),
    memoryAvailable(),
  ]);
  const bytes = db ? metaDiskBytes() : 0;
  const facts: Facts = {
    db,
    dataDaysOld: db ? (synced?.daysOld ?? null) : null,
    newestEvents: db ? newest : null,
    memoryAvailable: memory,
    dbShare: db ? volumeUsageShare(metaDir(), bytes) : null,
    pages: pageAnswers(),
    query: db && LIMITS.pages && probe.timer ? probeNow(probe, Date.now(), LIMITS.pages.maxQueryMs) : null,
  };
  const reasons = evaluate(facts);
  return { ok: reasons.length === 0, reasons, facts };
}
