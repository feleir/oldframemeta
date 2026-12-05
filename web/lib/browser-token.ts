// Stateless HMAC-SHA256 browser session token: proves a visitor ran the site's JS and completed
// a same-origin POST to /api/session without storing any PII or server-side session state.
// Only an expiry unix timestamp (seconds) and a truncated HMAC-SHA256 tag go into the cookie.
// Pure functions accept an optional clock and signing key; unit-tested in lib/__tests__/browser-token.test.ts.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { cookieReader, header } from "./page-cache-rules";
import { processSingleton } from "./process-singleton";

export const BROWSER_COOKIE = "ofm_s";
export const BROWSER_TTL_S = 6 * 3600;

const MAX_FUTURE_SKEW_S = 60;
const TOKEN_RE = /^\d{10,12}\.[A-Za-z0-9_-]{24}$/;
const SECRET_DOMAIN = "ofm-browser-session-v1";

function defaultSecret(): Buffer {
  return processSingleton("browserTokenSecret", () => {
    const origin = process.env.ORIGIN_SECRET;
    return origin ? createHmac("sha256", origin).update(SECRET_DOMAIN).digest() : randomBytes(32);
  });
}

function sign(exp: string, secret: string | Buffer): string {
  return createHmac("sha256", secret).update(exp).digest("base64url").slice(0, 24);
}

/** Issue a signed short-lived token (`<exp>.<sig>`) expiring BROWSER_TTL_S seconds after `nowSec`. */
export function issueBrowserToken(nowSec = Math.floor(Date.now() / 1000), secret?: string | Buffer): string {
  const exp = String(Math.floor(nowSec) + BROWSER_TTL_S);
  return `${exp}.${sign(exp, secret ?? defaultSecret())}`;
}

/** Whether `raw` is a validly signed, unexpired token within the allowed future skew. */
export function verifyBrowserToken(raw: string | null | undefined, nowSec = Math.floor(Date.now() / 1000), secret?: string | Buffer): boolean {
  if (!raw || !TOKEN_RE.test(raw)) return false;
  const dot = raw.indexOf(".");
  const expStr = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const exp = Number(expStr);
  if (exp <= nowSec || exp > nowSec + BROWSER_TTL_S + MAX_FUTURE_SKEW_S) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(expStr, secret ?? defaultSecret()));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether `req` carries a valid BROWSER_COOKIE in its Cookie header. */
export function hasBrowserToken(req: { headers: IncomingHttpHeaders }, nowSec = Math.floor(Date.now() / 1000), secret?: string | Buffer): boolean {
  const raw = cookieReader(header(req, "cookie"))(BROWSER_COOKIE);
  return verifyBrowserToken(raw, nowSec, secret);
}

/** Set-Cookie header value for `token`. */
export function browserCookieHeader(token: string, secure = process.env.NODE_ENV === "production"): string {
  return `${BROWSER_COOKIE}=${token}; Path=/; Max-Age=${BROWSER_TTL_S}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
