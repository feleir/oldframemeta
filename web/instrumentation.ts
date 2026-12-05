// Runs once when the server starts, on the Node.js runtime: put the page cache in front of the
// request handler (lib/page-cache.ts, off with PAGE_CACHE=0), start the warm-up that fills it
// after the start and after each data load (lib/warm.ts, off with PAGE_WARM=0), and start the
// healthchecks.io heartbeat (lib/heartbeat.ts; without HEALTHCHECK_URL it does nothing) and the
// self-check's timed query (lib/health.ts startHealthProbe), and log one
// line per page view (lib/pageviews.ts, off with PAGEVIEW_LOG=0).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLoadMonitor } = await import("./lib/load-shed");
    startLoadMonitor();
    const { installPageCache } = await import("./lib/page-cache");
    installPageCache();
    // After the page cache, so its wrapper is outermost and logs cached answers too.
    const { installPageViews } = await import("./lib/pageviews");
    installPageViews();
    // Last, so it is outermost: a request not through Cloudflare is refused before anything else runs
    // (lib/origin-lock.ts, on only with ORIGIN_LOCK=1 and ORIGIN_SECRET).
    const { installOriginLock } = await import("./lib/origin-lock");
    installOriginLock();
    const { startWarmup } = await import("./lib/warm");
    startWarmup();
    const { startHeartbeat } = await import("./lib/heartbeat");
    startHeartbeat();
    // The self-check's timed query, once a minute in the background (lib/health.ts; /api/health reads its last result).
    const { startHealthProbe } = await import("./lib/health");
    startHealthProbe();
  }
}
