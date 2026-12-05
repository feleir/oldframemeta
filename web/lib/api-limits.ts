// Per-address rate limits for the expensive endpoints the page cache does not cover: the deck
// builder's data routes (app/api/build, build/cards with up to 600 names, build/seed, rulesets) and
// the Budget page's price rows (app/api/archetype-prices). Token buckets per client address
// (lib/rate-limit.ts, lib/client-ip.ts), generous for a person (the builder asks once per change;
// its answers are cached by the browser) and tight for a script. Answers past the limit are a 429
// with Retry-After. The suggestion and event forms keep their own stricter window (five per ten minutes).
import { clientIpOfHeaders } from "./client-ip";
import { processSingleton } from "./process-singleton";
import { TokenBuckets } from "./rate-limit";

export interface Limit {
  burst: number;
  everyMs: number;
}

export const LIMITS = {
  build: { burst: 30, everyMs: 2_000 }, // /api/build and /api/build/seed: one archetype or card's data
  buildCards: { burst: 40, everyMs: 1_500 }, // /api/build/cards: one per card added from the search, or up to 600 names
  rulesets: { burst: 30, everyMs: 2_000 }, // /api/rulesets: up to 150 ids
  archetypePrices: { burst: 40, everyMs: 1_000 }, // /api/archetype-prices: up to 100 archetypes; Budget asks once a page (twice for ~200 rows)
  search: { burst: 60, everyMs: 500 }, // /api/search: generous burst for interactive typing, bounded for scripts
  session: { burst: 10, everyMs: 60_000 }, // /api/session: short-lived browser cookie; once per few hours per browser
} satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

const buckets = processSingleton("apiLimits", () => new Map<LimitName, TokenBuckets>());

function bucketsOf(name: LimitName): TokenBuckets {
  let b = buckets.get(name);
  if (!b) buckets.set(name, (b = new TokenBuckets(LIMITS[name])));
  return b;
}

/** Seconds a refused client should wait: about one token's time. */
export const retryAfterOf = (name: LimitName) => Math.max(1, Math.ceil(LIMITS[name].everyMs / 1000));

/** Take a token for this client under `name`: true when allowed. */
export function allow(name: LimitName, ip: string): boolean {
  return bucketsOf(name).take(ip || "unknown");
}

/** The 429 answer for `name`. */
export function tooMany(name: LimitName): Response {
  return Response.json(
    { error: "Too many requests; try again in a moment." },
    { status: 429, headers: { "retry-after": String(retryAfterOf(name)), "cache-control": "no-store" } },
  );
}

/** For a route handler: null when the request may go on, else the 429. */
export function limitRequest(name: LimitName, req: Pick<Request, "headers">): Response | null {
  return allow(name, clientIpOfHeaders(req.headers)) ? null : tooMany(name);
}
