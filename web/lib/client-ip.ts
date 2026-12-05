// The visitor's address, for the rate limits (lib/page-cache.ts, the API routes) and the page-view
// log's salted client tag (lib/pageviews.ts).
//
// The site runs on Fly behind Cloudflare. Fly's proxy sets Fly-Client-IP (and overwrites one a client
// sends), but behind Cloudflare that is a Cloudflare edge address, shared by many visitors. Cloudflare
// puts the visitor's address in CF-Connecting-IP, which anyone reaching the origin directly can also
// write. So CF-Connecting-IP is read only when the request provably came through Cloudflare: the
// ORIGIN_SECRET environment variable is set and the request carries the same value in `x-origin-secret`
// (added by a Cloudflare Transform Rule: docs/SECURITY.md). Otherwise Fly-Client-IP, else (a local
// `npm start`) the socket's address. X-Forwarded-For is the client's to write and is never read.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

type Get = (name: string) => string | null | undefined;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether `given` equals the configured origin secret or its previous value during rotation (constant time; false when none is configured). */
export function fromCloudflare(
  given: string | null | undefined,
  secret = process.env.ORIGIN_SECRET,
  prevSecret = process.env.ORIGIN_SECRET_PREV,
): boolean {
  if (!given) return false;
  const cur = !!secret && sameSecret(given, secret);
  const prev = !!prevSecret && sameSecret(given, prevSecret);
  return cur || prev;
}

/** The address from request headers (`get` reads one, lower-case name), else `fallback`. */
export function clientIpFrom(
  get: Get,
  fallback = "",
  secret = process.env.ORIGIN_SECRET,
  prevSecret = process.env.ORIGIN_SECRET_PREV,
): string {
  if (fromCloudflare(get("x-origin-secret")?.trim(), secret, prevSecret)) {
    const cf = get("cf-connecting-ip")?.trim();
    if (cf && isIP(cf)) return cf;
  }
  const fly = get("fly-client-ip")?.trim();
  return fly || fallback;
}

/**
 * Whether the request's address is the visitor's own: true once the origin is locked to Cloudflare
 * (ORIGIN_SECRET, docs/SECURITY.md). Until then Fly-Client-IP is a Cloudflare edge address shared by
 * every visitor behind that edge, so per-address budgets would throttle many people as one.
 */
export function trustedClientIp(
  req: Pick<IncomingMessage, "headers">,
  secret = process.env.ORIGIN_SECRET,
  prevSecret = process.env.ORIGIN_SECRET_PREV,
): boolean {
  return fromCloudflare(first(req.headers["x-origin-secret"])?.trim(), secret, prevSecret);
}

/** The address of a Node request: CF-Connecting-IP (when proven), Fly-Client-IP, else the connection's own. */
export function clientIp(
  req: Pick<IncomingMessage, "headers" | "socket">,
  secret = process.env.ORIGIN_SECRET,
  prevSecret = process.env.ORIGIN_SECRET_PREV,
): string {
  return clientIpFrom((n) => first(req.headers[n]), req.socket?.remoteAddress || "", secret, prevSecret);
}

/** The address of a route handler's request (Headers, from `request.headers` or next/headers), or "unknown". */
export function clientIpOfHeaders(
  h: Pick<Headers, "get">,
  secret = process.env.ORIGIN_SECRET,
  prevSecret = process.env.ORIGIN_SECRET_PREV,
): string {
  return clientIpFrom((n) => h.get(n), "unknown", secret, prevSecret);
}

// A random salt per UTC day, kept in memory only: a tag says "the same client today", and cannot be
// turned back into an address (2^32 IPv4 addresses are cheap to hash without one) or followed across days.
let salt: { day: string; value: Buffer } | null = null;

/** A short tag for an address, the same within a UTC day (and process), unrelated across days. */
export function clientTagOf(ip: string, now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  if (salt?.day !== day) salt = { day, value: randomBytes(16) };
  return `c${createHash("sha256").update(salt.value).update(ip).digest("hex").slice(0, 6)}`;
}
