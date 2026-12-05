// JSON answers for the API routes (app/api/*): a cacheable answer, and the answer a route gives when
// its queries fail (logged; never cached, so the next request tries again). Unit-tested in
// lib/__tests__/api-response.test.ts.
//
//   try {
//     return jsonCached(await buildData(…), modeCache(req, DATA_MODES));  // public, an hour
//   } catch (err) {
//     return unavailable("build data", err, { cards: [] });       // 503 { cards: [], error: "unavailable" }
//   }
//
// An answer that depends on the format, currency or CE choice may be kept publicly (browsers, a CDN,
// keyed by URL only) only when the URL itself names that choice: proxy.ts otherwise takes it from the
// visitor's cookies or Referer, and a shared cache would hand one visitor's prices to another.
// modeCache gives the public header when the URL names every choice the answer reads, else PERSONAL.

import { isCurrency } from "./currency";
import { isGameFormat, profile } from "./formats";

/** The data changes with the weekly load: an hour fresh, a day stale while revalidating. */
export const DATA_CACHE = "public, max-age=3600, stale-while-revalidate=86400";
/** An answer that depends on the visitor's cookies: not kept by any cache. */
export const PERSONAL = "private, no-store";

/** The choices an answer can read from the request (lib/request-mode.ts). */
export type ModeKey = "format" | "cur" | "ce";

/** The choices a data answer (prices, card rates: the builder, archetype prices) reads: format, currency and CE. */
export const DATA_MODES: readonly ModeKey[] = ["format", "cur", "ce"];

const VALID: Record<ModeKey, (v: string) => boolean> = {
  format: isGameFormat,
  cur: isCurrency,
  ce: (v) => v === "0" || v === "1",
};

/**
 * `cacheControl` when the request's URL names every choice in `keys` (CE only counts in a format that
 * offers it), else PERSONAL.
 */
export function modeCache(req: Pick<Request, "url">, keys: readonly ModeKey[], cacheControl = DATA_CACHE): string {
  const sp = new URL(req.url).searchParams;
  for (const k of keys) {
    if (k === "ce") {
      const f = sp.get("format");
      if (!isGameFormat(f) || !profile(f).collectorsEdition) continue;
    }
    if (!VALID[k](sp.get(k) ?? "")) return PERSONAL;
  }
  return cacheControl;
}

/** `body` as JSON with a Cache-Control header (`status` for answers like a 404 that may be kept as well). */
export function jsonCached(body: unknown, cacheControl = DATA_CACHE, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": cacheControl } });
}

/** The 503 of a failed query: logs `what: message`, answers `body` with `error: "unavailable"`, not cached. */
export function unavailable(what: string, err: unknown, body: Record<string, unknown> = {}): Response {
  console.error(`${what}:`, err instanceof Error ? err.message : String(err));
  return Response.json({ ...body, error: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
}
