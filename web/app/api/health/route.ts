// Health check for Fly and for people. Fly's proxy routes away from a machine whose check fails,
// so only a hard failure (SQLite meta database unreachable) returns 503; the softer warnings from the
// self-check (stale data, low memory, volume filling up, pages answering 5xx or slowly, a slow
// timed query: lib/health.ts) are listed with a 200 and reach the owner through the healthchecks.io
// heartbeat instead (lib/heartbeat.ts). A slow site must not also be routed away from (one machine).
// Cached for 5 seconds in-process so rapid health polls do not hammer the worker pool (`?fresh=1` bypasses it).
import { pageHealthJson, selfCheck } from "@/lib/health";

export const dynamic = "force-dynamic";

const HEALTH_CACHE_MS = 5_000;

interface CachedHealth {
  at: number;
  status: number;
  body: Record<string, unknown>;
}

let cached: CachedHealth | null = null;
let inflight: Promise<CachedHealth> | null = null;

async function compute(): Promise<CachedHealth> {
  const { ok, reasons, facts } = await selfCheck();
  const entry: CachedHealth = {
    at: Date.now(),
    status: facts.db ? 200 : 503,
    body: {
      ok,
      reasons,
      data_days_old: facts.dataDaysOld,
      memory_available: facts.memoryAvailable === null ? null : Math.round(facts.memoryAvailable * 100) / 100,
      db_volume_share: facts.dbShare === null ? null : Math.round(facts.dbShare * 100) / 100,
      ...pageHealthJson(facts),
    },
  };
  cached = entry;
  return entry;
}

export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  const now = Date.now();
  let entry: CachedHealth;
  if (!fresh && cached && now - cached.at < HEALTH_CACHE_MS) {
    entry = cached;
  } else if (!fresh && inflight) {
    entry = await inflight;
  } else {
    const run = compute().finally(() => {
      if (inflight === run) inflight = null;
    });
    if (!fresh) inflight = run;
    entry = await run;
  }
  return Response.json(entry.body, { status: entry.status, headers: { "cache-control": "no-store" } });
}
