// Adaptive CPU / event-loop / memory load shedder.
// Samples Linux /proc/stat (CPU busy + hypervisor steal), /proc/meminfo (available memory share),
// and Node's event-loop delay histogram (p95) on a background timer, feeding a three-state
// hysteresis state machine ("normal" -> "elevated" -> "shed") so transient spikes or noisy
// deadbands do not flap. Pure helpers are exported for deterministic unit testing.
import { readFile } from "node:fs/promises";
import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { processSingleton } from "./process-singleton";

export type Pressure = "normal" | "elevated" | "shed";

export interface CpuSample {
  total: number;
  idle: number;
  steal: number;
}

export interface LoadMetrics {
  stealPct: number;
  cpuPct: number;
  eventLoopP95Ms: number;
  memAvailShare: number;
}

const DEFAULT_INTERVAL_MS = 3_000;
const EL_RESOLUTION_MS = 20;

const DEFAULT_METRICS: LoadMetrics = {
  stealPct: 0,
  cpuPct: 0,
  eventLoopP95Ms: 0,
  memAvailShare: 1,
};

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

/**
 * Parse the aggregate `cpu ...` line from Linux `/proc/stat`.
 * Fields: user, nice, system, idle, iowait, irq, softirq, steal, ...
 * Returns null when the line is missing, truncated (<4 fields), or has non-numeric fields.
 */
export function parseProcStat(raw: string): CpuSample | null {
  const match = /^cpu\s+(.+)$/m.exec(raw);
  if (!match) return null;
  const parts = match[1].trim().split(/\s+/);
  if (parts.length < 4) return null;

  let total = 0;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isFinite(n)) return null;
    nums.push(n);
    total += n;
  }
  if (!Number.isFinite(total)) return null;

  return {
    total,
    idle: nums[3] + (nums[4] ?? 0),
    steal: nums[7] ?? 0,
  };
}

/** Compute busy CPU % and hypervisor steal % between two `/proc/stat` samples, clamped to [0, 100]. */
export function cpuDelta(prev: CpuSample, cur: CpuSample): { cpuPct: number; stealPct: number } {
  const dTotal = cur.total - prev.total;
  if (!Number.isFinite(dTotal) || dTotal <= 0) return { cpuPct: 0, stealPct: 0 };
  const dIdle = cur.idle - prev.idle;
  const dSteal = cur.steal - prev.steal;
  return {
    cpuPct: clamp((1 - dIdle / dTotal) * 100, 0, 100),
    stealPct: clamp((dSteal / dTotal) * 100, 0, 100),
  };
}

/** Parse `MemAvailable / MemTotal` from Linux `/proc/meminfo`, clamped to [0, 1], or null if missing/zero. */
export function parseMemAvailShare(raw: string): number | null {
  const kb = (key: string): number => {
    const m = new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(raw);
    return m ? Number(m[1]) : NaN;
  };
  const total = kb("MemTotal");
  const avail = kb("MemAvailable");
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(avail) || avail < 0) return null;
  return clamp(avail / total, 0, 1);
}

/**
 * Deterministic hysteresis state machine mapping load metrics and previous pressure to the next level:
 * - Enter "shed" from any state:   steal >= 35 || mem <= 0.12 || el >= 500
 * - Recover from "shed" only when: steal < 20  && mem > 0.16  && el < 250
 * - Enter "elevated" from "normal": steal >= 15 || mem <= 0.18 || el >= 150
 * - Clear "elevated" only when:    steal < 8   && mem > 0.22  && el < 75
 */
export function pressureOf(m: LoadMetrics, prev: Pressure = "normal"): Pressure {
  if (m.stealPct >= 35 || m.memAvailShare <= 0.12 || m.eventLoopP95Ms >= 500) return "shed";
  const shedRecovered = m.stealPct < 20 && m.memAvailShare > 0.16 && m.eventLoopP95Ms < 250;
  if (prev === "shed" && !shedRecovered) return "shed";
  if (m.stealPct >= 15 || m.memAvailShare <= 0.18 || m.eventLoopP95Ms >= 150) return "elevated";
  const elevatedCleared = m.stealPct < 8 && m.memAvailShare > 0.22 && m.eventLoopP95Ms < 75;
  if (prev !== "normal" && !elevatedCleared) return "elevated";
  return "normal";
}

interface LoadShedState {
  pressure: Pressure;
  metrics: LoadMetrics;
  prevCpu: CpuSample | null;
  histogram: IntervalHistogram | null;
  timer: ReturnType<typeof setInterval> | null;
  sampling: boolean;
}

const state = processSingleton<LoadShedState>("loadShed", () => ({
  pressure: "normal",
  metrics: { ...DEFAULT_METRICS },
  prevCpu: null,
  histogram: null,
  timer: null,
  sampling: false,
}));

async function readProc(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}

async function sample(h: IntervalHistogram): Promise<void> {
  if (state.sampling) return;
  state.sampling = true;
  try {
    const [statRaw, memRaw] = await Promise.all([readProc("/proc/stat"), readProc("/proc/meminfo")]);
    if (state.histogram !== h) return;

    const curCpu = statRaw !== null ? parseProcStat(statRaw) : null;
    let cpuPct = 0;
    let stealPct = 0;
    if (curCpu) {
      if (state.prevCpu) {
        ({ cpuPct, stealPct } = cpuDelta(state.prevCpu, curCpu));
      }
      state.prevCpu = curCpu;
    }

    const memAvailShare = (memRaw !== null ? parseMemAvailShare(memRaw) : null) ?? 1;

    const p95Ns = h.count > 0 ? h.percentile(95) : 0;
    h.reset();
    const eventLoopP95Ms = Number.isFinite(p95Ns) && p95Ns > 0 ? p95Ns / 1e6 : 0;

    const metrics: LoadMetrics = { stealPct, cpuPct, eventLoopP95Ms, memAvailShare };
    const prev = state.pressure;
    const next = pressureOf(metrics, prev);
    state.metrics = metrics;
    state.pressure = next;
    if (next !== prev) {
      console.warn(
        `load shed: ${prev} -> ${next} (steal=${metrics.stealPct.toFixed(1)}% cpu=${metrics.cpuPct.toFixed(1)}% el=${Math.round(metrics.eventLoopP95Ms)}ms mem=${Math.round(metrics.memAvailShare * 100)}%)`,
      );
    }
  } finally {
    state.sampling = false;
  }
}

/** Start the background CPU / memory / event-loop monitor (idempotent; timer is unref'd). */
export function startLoadMonitor(intervalMs = DEFAULT_INTERVAL_MS): void {
  if (state.timer) return;
  const h = monitorEventLoopDelay({ resolution: EL_RESOLUTION_MS });
  h.enable();
  state.histogram = h;
  // Seed initial CPU counters so the first interval tick can report a real delta.
  void readProc("/proc/stat").then((raw) => {
    if (state.histogram === h && state.prevCpu === null && raw !== null) {
      state.prevCpu = parseProcStat(raw);
    }
  });
  const every = intervalMs > 0 ? intervalMs : DEFAULT_INTERVAL_MS;
  state.timer = setInterval(() => void sample(h), every);
  state.timer.unref();
}

/** Stop the background monitor's timer and event-loop histogram. */
export function stopLoadMonitor(): void {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  if (state.histogram) {
    state.histogram.disable();
    state.histogram = null;
  }
  state.prevCpu = null;
  state.sampling = false;
}

/** Current load-shedding pressure level. */
export function currentPressure(): Pressure {
  return state.pressure;
}

/** Snapshot of the latest sampled load metrics. */
export function currentLoadMetrics(): LoadMetrics {
  return { ...state.metrics };
}
