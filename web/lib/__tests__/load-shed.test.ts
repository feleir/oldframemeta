// Adaptive CPU / event-loop / memory load shedder: /proc parsers, CPU delta, hysteresis state machine, and monitor lifecycle.
import assert from "node:assert/strict";
import test from "node:test";
import {
  cpuDelta,
  currentLoadMetrics,
  currentPressure,
  parseMemAvailShare,
  parseProcStat,
  pressureOf,
  startLoadMonitor,
  stopLoadMonitor,
  type LoadMetrics,
} from "../load-shed";

const CALM: LoadMetrics = { stealPct: 0, cpuPct: 10, eventLoopP95Ms: 5, memAvailShare: 0.6 };

const metrics = (overrides: Partial<LoadMetrics> = {}): LoadMetrics => ({ ...CALM, ...overrides });

test("parseProcStat: parses full 10-field Linux /proc/stat aggregate cpu line", () => {
  const raw = [
    "cpu  10132153 290696 3084719 46828483 16683 0 25195 420 175628 0",
    "cpu0 1393280 32966 572056 13343292 6130 0 17875 100 23933 0",
    "intr 987654321 0 0",
  ].join("\n");

  const sample = parseProcStat(raw);
  assert.deepEqual(sample, {
    total: 10132153 + 290696 + 3084719 + 46828483 + 16683 + 0 + 25195 + 420 + 175628 + 0,
    idle: 46828483 + 16683,
    steal: 420,
  });
});

test("parseProcStat: handles shorter lines without steal or iowait", () => {
  assert.deepEqual(parseProcStat("cpu  100 10 20 500 5 1 2\n"), {
    total: 638,
    idle: 505,
    steal: 0,
  });
  assert.deepEqual(parseProcStat("cpu 100 10 20 500\r\n"), {
    total: 630,
    idle: 500,
    steal: 0,
  });
});

test("parseProcStat: returns null on invalid, truncated, or missing aggregate cpu line", () => {
  assert.equal(parseProcStat(""), null);
  assert.equal(parseProcStat("cpu0 100 10 20 500 5 1 2 0\n"), null);
  assert.equal(parseProcStat("cpu 100 10 20\n"), null);
  assert.equal(parseProcStat("cpu 100 10 foo 500 5 1 2 0\n"), null);
  assert.equal(parseProcStat("cpu 100 -10 20 500 5 1 2 0\n"), null);
});

test("cpuDelta: computes busy CPU and steal percentages and clamps edge cases", () => {
  const prev = { total: 1000, idle: 600, steal: 50 };
  const cur = { total: 1200, idle: 650, steal: 90 };
  // dTotal = 200, dIdle = 50 -> cpuPct = 75%, dSteal = 40 -> stealPct = 20%
  assert.deepEqual(cpuDelta(prev, cur), { cpuPct: 75, stealPct: 20 });

  // Fully idle interval
  assert.deepEqual(cpuDelta({ total: 100, idle: 50, steal: 0 }, { total: 200, idle: 150, steal: 0 }), {
    cpuPct: 0,
    stealPct: 0,
  });

  // Zero or backwards total counter -> 0%
  assert.deepEqual(cpuDelta(prev, prev), { cpuPct: 0, stealPct: 0 });
  assert.deepEqual(cpuDelta(cur, prev), { cpuPct: 0, stealPct: 0 });

  // Counter skew outside [0, 100] is clamped
  assert.deepEqual(cpuDelta({ total: 100, idle: 50, steal: 10 }, { total: 200, idle: 200, steal: 5 }), {
    cpuPct: 0,
    stealPct: 0,
  });
  assert.deepEqual(cpuDelta({ total: 100, idle: 50, steal: 10 }, { total: 200, idle: 40, steal: 250 }), {
    cpuPct: 100,
    stealPct: 100,
  });
});

test("parseMemAvailShare: parses /proc/meminfo, clamps to [0, 1], and rejects missing/zero", () => {
  const raw = [
    "MemTotal:        1000000 kB",
    "MemFree:          120000 kB",
    "MemAvailable:     250000 kB",
    "Buffers:           40000 kB",
  ].join("\n");
  assert.equal(parseMemAvailShare(raw), 0.25);

  // Order-independent and handles zero MemAvailable (OOM)
  assert.equal(parseMemAvailShare("MemAvailable: 0 kB\nMemTotal: 1000 kB\n"), 0);

  // Clamped above 1
  assert.equal(parseMemAvailShare("MemTotal: 1000 kB\nMemAvailable: 1200 kB\n"), 1);

  // Missing or zero MemTotal -> null
  assert.equal(parseMemAvailShare("MemTotal: 0 kB\nMemAvailable: 0 kB\n"), null);
  assert.equal(parseMemAvailShare("MemTotal: 1000 kB\nMemFree: 500 kB\n"), null);
  assert.equal(parseMemAvailShare("MemAvailable: 500 kB\n"), null);
  assert.equal(parseMemAvailShare(""), null);
});

test("pressureOf: normal -> elevated entry thresholds for each signal", () => {
  assert.equal(pressureOf(CALM), "normal");

  // Just below elevated thresholds stays normal
  assert.equal(pressureOf(metrics({ stealPct: 14.9 }), "normal"), "normal");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.181 }), "normal"), "normal");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 149.9 }), "normal"), "normal");

  // At exact elevated thresholds enters elevated
  assert.equal(pressureOf(metrics({ stealPct: 15 }), "normal"), "elevated");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.18 }), "normal"), "elevated");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 150 }), "normal"), "elevated");
});

test("pressureOf: elevated deadband prevents flapping and requires all clear conditions", () => {
  // Deadband values keep elevated even though they wouldn't trigger elevated from normal
  assert.equal(pressureOf(metrics({ stealPct: 12 }), "elevated"), "elevated");
  assert.equal(pressureOf(metrics({ stealPct: 8 }), "elevated"), "elevated");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.20 }), "elevated"), "elevated");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.22 }), "elevated"), "elevated");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 100 }), "elevated"), "elevated");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 75 }), "elevated"), "elevated");

  // Two clear + one still in deadband stays elevated
  assert.equal(
    pressureOf(metrics({ stealPct: 2, memAvailShare: 0.5, eventLoopP95Ms: 80 }), "elevated"),
    "elevated",
  );

  // All three strictly past clear thresholds -> normal
  assert.equal(
    pressureOf(metrics({ stealPct: 7.9, memAvailShare: 0.221, eventLoopP95Ms: 74.9 }), "elevated"),
    "normal",
  );
});

test("pressureOf: direct normal -> shed and elevated -> shed entry thresholds", () => {
  for (const prev of ["normal", "elevated", "shed"] as const) {
    assert.equal(pressureOf(metrics({ stealPct: 35 }), prev), "shed");
    assert.equal(pressureOf(metrics({ memAvailShare: 0.12 }), prev), "shed");
    assert.equal(pressureOf(metrics({ eventLoopP95Ms: 500 }), prev), "shed");
  }
});

test("pressureOf: shed deadband prevents flapping and requires all recovery conditions", () => {
  // In shed deadband -> stay shed
  assert.equal(pressureOf(metrics({ stealPct: 25 }), "shed"), "shed");
  assert.equal(pressureOf(metrics({ stealPct: 20 }), "shed"), "shed");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.14 }), "shed"), "shed");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.16 }), "shed"), "shed");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 300 }), "shed"), "shed");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 250 }), "shed"), "shed");

  // Two recovered + one still blocking recovery -> stay shed
  assert.equal(
    pressureOf(metrics({ stealPct: 5, memAvailShare: 0.15, eventLoopP95Ms: 10 }), "shed"),
    "shed",
  );
  assert.equal(
    pressureOf(metrics({ stealPct: 21, memAvailShare: 0.5, eventLoopP95Ms: 10 }), "shed"),
    "shed",
  );
  assert.equal(
    pressureOf(metrics({ stealPct: 5, memAvailShare: 0.5, eventLoopP95Ms: 260 }), "shed"),
    "shed",
  );
});

test("pressureOf: shed -> elevated -> normal gradual recovery and direct shed -> normal drop", () => {
  // Gradual step-down: normal -> shed -> shed (deadband) -> elevated (above enter) -> elevated (deadband) -> normal
  let p = pressureOf(CALM, "normal");
  assert.equal(p, "normal");

  p = pressureOf(metrics({ stealPct: 40 }), p);
  assert.equal(p, "shed");

  p = pressureOf(metrics({ stealPct: 22 }), p);
  assert.equal(p, "shed");

  p = pressureOf(metrics({ stealPct: 18 }), p);
  assert.equal(p, "elevated");

  p = pressureOf(metrics({ stealPct: 10 }), p);
  assert.equal(p, "elevated");

  p = pressureOf(metrics({ stealPct: 5 }), p);
  assert.equal(p, "normal");

  // Shed recovering into elevated deadband (e.g. steal=12) lands in elevated rather than snapping to normal
  assert.equal(pressureOf(metrics({ stealPct: 12 }), "shed"), "elevated");
  assert.equal(pressureOf(metrics({ memAvailShare: 0.20 }), "shed"), "elevated");
  assert.equal(pressureOf(metrics({ eventLoopP95Ms: 100 }), "shed"), "elevated");

  // Direct shed -> normal when all metrics drop completely past elevated-clear thresholds
  assert.equal(pressureOf(CALM, "shed"), "normal");
  assert.equal(
    pressureOf(metrics({ stealPct: 7.9, memAvailShare: 0.221, eventLoopP95Ms: 74.9 }), "shed"),
    "normal",
  );
});

test("runtime monitor: startLoadMonitor is idempotent, samples safely, and stopLoadMonitor cleans up", async () => {
  stopLoadMonitor();
  assert.equal(currentPressure(), "normal");
  const initial = currentLoadMetrics();
  assert.equal(initial.memAvailShare, 1);
  // Defensive copy: mutating returned object does not mutate internal state
  initial.stealPct = 99;
  assert.equal(currentLoadMetrics().stealPct, 0);

  startLoadMonitor(25);
  startLoadMonitor(25); // idempotent second call
  try {
    await new Promise((resolve) => setTimeout(resolve, 80));
    const m = currentLoadMetrics();
    assert.ok(m.stealPct >= 0 && m.stealPct <= 100);
    assert.ok(m.cpuPct >= 0 && m.cpuPct <= 100);
    assert.ok(m.memAvailShare >= 0 && m.memAvailShare <= 1);
    assert.ok(Number.isFinite(m.eventLoopP95Ms) && m.eventLoopP95Ms >= 0);
    assert.ok(["normal", "elevated", "shed"].includes(currentPressure()));
  } finally {
    stopLoadMonitor();
  }
});
