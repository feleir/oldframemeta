// The origin lock: with ORIGIN_LOCK=1 (and ORIGIN_SECRET set), a request that did not come through
// Cloudflare gets a 403 instead of a page. Cloudflare's Transform Rule adds `x-origin-secret` to every
// request it forwards (docs/SECURITY.md); a request sent straight to the Fly app (oldframemeta.fly.dev,
// or the app's IP with our host name) has no such header, so it skips Cloudflare's bot rules, its cache
// and its rate limits. On 19 Nov 2026 one client made 68 page requests that way in a few hours.
//
// Let through without the header:
// - /api/health, which Fly's own health checks call on the machine (web/fly.toml);
// - requests from the machine itself (127.0.0.1 / ::1): the page cache's warm-up (lib/warm.ts).
// Off by default; `fly secrets unset ORIGIN_LOCK -a oldframemeta` turns it off again.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { fromCloudflare } from "./client-ip";
import { processSingleton } from "./process-singleton";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const OPEN_PATHS = new Set(["/api/health"]);

/** Whether a request may reach the site: always when the lock is off, else through Cloudflare or a listed exception. */
export function originAllowed(o: {
  lock: boolean;
  secret: string | undefined;
  prevSecret?: string | undefined;
  given: string | undefined;
  remote: string | undefined;
  url: string | undefined;
}): boolean {
  if (!o.lock || (!o.secret && !o.prevSecret)) return true;
  const path = (o.url ?? "/").split("?")[0];
  if (OPEN_PATHS.has(path)) return true;
  if (o.remote && LOOPBACK.has(o.remote)) return true;
  return fromCloudflare(o.given?.trim(), o.secret ?? "", o.prevSecret ?? "");
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Put the lock in front of every request handler (outermost: before the page cache and the page-view log). */
export function installOriginLock() {
  const state = processSingleton("originLock", () => ({ installed: false, refused: 0 }));
  if (state.installed || process.env.ORIGIN_LOCK !== "1" || (!process.env.ORIGIN_SECRET && !process.env.ORIGIN_SECRET_PREV)) return;
  state.installed = true;
  console.log("origin lock: on (requests without Cloudflare's x-origin-secret get 403)");
  setInterval(() => {
    if (state.refused) console.log(`origin lock: ${state.refused} request(s) not through Cloudflare refused in the last 10 minutes`);
    state.refused = 0;
  }, 600_000).unref();
  const emit = http.Server.prototype.emit as (this: http.Server, ...a: unknown[]) => boolean;
  http.Server.prototype.emit = function (this: http.Server, ...args: unknown[]) {
    if (args[0] === "request") {
      const [, req, res] = args as [string, IncomingMessage, ServerResponse];
      const allowed = originAllowed({
        lock: true,
        secret: process.env.ORIGIN_SECRET,
        prevSecret: process.env.ORIGIN_SECRET_PREV,
        given: first(req.headers["x-origin-secret"]),
        remote: req.socket?.remoteAddress,
        url: req.url,
      });
      if (!allowed) {
        state.refused++;
        res.statusCode = 403;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.end("Please use https://oldframemeta.com\n");
        return true;
      }
    }
    return emit.apply(this, args);
  } as typeof http.Server.prototype.emit;
}
