// Dead man's switch: every 5 minutes the server runs its self-check (lib/health.ts) and pings
// HEALTHCHECK_URL (a healthchecks.io check, period 5 min). A healthy check pings the URL; an
// unhealthy one pings `<url>/fail` with the reasons as the body, so the alert email says what is
// wrong. If the machine is down or crash-looping, the pings stop and healthchecks.io alerts after
// its grace period. Started once per server by instrumentation.ts; does nothing without the URL.
import { pageHealthDetail, selfCheck } from "./health";
import { processSingleton } from "./process-singleton";

const EVERY_MS = 5 * 60_000;
const FIRST_MS = 60_000; // let the server warm up first

const state = processSingleton("heartbeat", () => ({ timer: null as ReturnType<typeof setInterval> | null }));

async function beat(url: string) {
  const { ok, reasons, facts } = await selfCheck();
  // The page counts and the timed query's time (lib/health-rules.ts pageHealthDetail: counts only), kept by
  // healthchecks.io with each ping and logged here; /api/health shows only the verdicts.
  const detail = pageHealthDetail(facts);
  console.log(`health: ${ok ? "ok" : "failing"}; ${detail}`);
  try {
    await fetch(ok ? url : `${url}/fail`, {
      method: "POST",
      body: [...(ok ? ["ok"] : reasons), detail].join("\n"),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error("heartbeat:", (e as Error).message);
  }
  if (!ok) console.error("health:", reasons.join("; "));
}

export function startHeartbeat() {
  const url = process.env.HEALTHCHECK_URL?.trim().replace(/\/$/, "");
  if (!url || state.timer) return;
  setTimeout(() => void beat(url), FIRST_MS).unref();
  state.timer = setInterval(() => void beat(url), EVERY_MS);
  state.timer.unref();
}
