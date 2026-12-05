# Security notes

How the site defends itself. The site (`web/`, Next.js 16) runs on Fly.io behind Cloudflare; all data is
public and read-only. There are no user accounts, no admin UI, and no server-side writable database
(`/build` saved decks and owned cards live only in browser `localStorage`).

## Client address behind Cloudflare

`web/lib/client-ip.ts` decides the address used by rate limits and page-view tags:

1. `CF-Connecting-IP`, only when `ORIGIN_SECRET` (or `ORIGIN_SECRET_PREV` during rotation) is set **and** the request carries a matching value in the
   `x-origin-secret` header (compared in constant time);
2. else `Fly-Client-IP` (overwritten by Fly's proxy; behind Cloudflare it is a Cloudflare edge address,
   coarse but not forgeable);
3. else the socket's address (local `npm start`).

`X-Forwarded-For` is never read.

### Origin lock

`web/lib/origin-lock.ts` (`ORIGIN_LOCK=1` with `ORIGIN_SECRET` set) returns `403` to any request that
reaches the Fly origin without a matching `x-origin-secret` header (against `ORIGIN_SECRET` or optional
`ORIGIN_SECRET_PREV`), except `/api/health` (Fly health checks) and local loopback warm-up/revalidation
requests (`127.0.0.1` / `::1`).

To configure or rotate without downtime:

1. Generate a new secret: `openssl rand -hex 32`.
2. Stage the rotation on Fly, keeping the old value in `ORIGIN_SECRET_PREV`:
   `fly secrets set ORIGIN_SECRET=<new> ORIGIN_SECRET_PREV=<old> -a oldframemeta`.
3. In Cloudflare → Rules → Transform Rules → **Modify Request Header**, update static request header
   `x-origin-secret` to `<new>`.
4. Once propagated, clear `ORIGIN_SECRET_PREV`: `fly secrets unset ORIGIN_SECRET_PREV -a oldframemeta`.

## Read-only data and Tigris S3 integrity

- The site opens serving SQLite files (`premodern.sqlite`, `oldschool.sqlite` in `META_DIR`) with
  `readOnly: true` and `PRAGMA query_only = ON` (`web/lib/db.ts`); it never writes to them.
- `web/lib/meta-sync.ts` fetches `latest.json` and gzipped builds from Tigris S3 using AWS SigV4 signed
  requests (`BUCKET_NAME`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`).
- Each downloaded file is gunzipped to a hidden temp file and verified against the manifest's `sha256`
  digest (falling back to `PRAGMA quick_check` if no digest is present). All formats are staged and verified
  before being atomically renamed into place back-to-back (`oldschool.sqlite` then `premodern.sqlite`). On
  any verification error, all staged temp files are unlinked and the live databases are untouched.

## Page cache

`web/lib/page-cache.ts` caches rendered public pages in memory (and optionally on disk in `PAGE_CACHE_DIR`,
mode `0600` inside `0700`, hashed filenames). Rules (`web/lib/page-cache-rules.ts`, unit-tested):

- Only `200` responses for public page routes are kept (`/api/*`, static assets, and non-200 answers are
  never cached).
- A response whose `Cache-Control` contains `private` or `no-store` is not kept, **except** Next.js 16's
  exact dynamic default (`private, no-cache, no-store, max-age=0, must-revalidate`).
- Any response can opt out with `x-no-page-cache: 1`.
- A response setting any cookie other than the site's own `fmt`, `currency`, and `ce` is never kept.
- Background stale re-renders replay only the bounded headers and preference cookies in the cache key
  (`replayHeaders`), authenticated on loopback with a per-process random `x-page-cache-revalidate` secret
  compared in constant time.
- API answers (`web/lib/api-response.ts` `modeCache`) send `public` cache headers only when the URL
  explicitly names the format, currency, and CE choice they depend on; otherwise `private, no-store`.

## Content Security Policy and headers

`web/next.config.ts` sends `Content-Security-Policy` with `script-src 'self' 'unsafe-inline'` on purpose:

- A per-request nonce would make every rendered page unique, disabling the shared page cache.
- Next.js 16 inlines per-page RSC payloads (`self.__next_f.push(…)`), which vary across pages and data
  loads so a static hash list cannot cover them.

Mitigations: React escapes all rendered values, no user input reaches `dangerouslySetInnerHTML`, and the
rest of the policy is locked down (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`,
`form-action 'self'`, `frame-ancestors 'self'`, `connect-src 'self'`, `img-src 'self' data: blob: https://*.scryfall.io`).

Other headers: HSTS (`max-age=31536000; includeSubDomains`), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, a restrictive
`Permissions-Policy`, and `poweredByHeader: false`.

## Forms and rate limits

- `POST /api/suggest` and `POST /api/submit-event` require `Content-Type: application/json`, a same-origin
  `Origin` header (`web/lib/same-origin-post.ts`), bounded request bodies (`readBody`), a honeypot field,
  and share a per-address limit of 5 messages per 10 minutes (`web/lib/contact-delivery.ts`).
- `GET /api/search`, `/api/build`, `/api/build/seed`, `/api/build/cards`, `/api/archetype-prices`, `/api/rulesets`,
  and `POST /api/session` enforce per-address token buckets (`web/lib/api-limits.ts`), answering `429` with `Retry-After`.
  `POST /api/session` also requires a same-origin JSON `Origin` (`sameOriginJsonPost`) and sets a stateless
  HMAC-signed, short-lived `HttpOnly` cookie (`ofm_s`, `web/lib/browser-token.ts`, zero PII) used to distinguish
  hydrated browsers from header-spoofing HTTP scrapers.
- Uncached filtered page renders and cookie-less long-tail misses (`/cards/*`, `/decks/*`, `/events/*`) are gated
  by per-address and global token buckets (`web/lib/page-cache-rules.ts` `gateFiltered`, `allowLongTailMiss`),
  adaptive CPU-steal / memory / event-loop pressure shedding (`web/lib/load-shed.ts`), pinned hot-cache eviction
  with stale-if-error (`web/lib/page-store.ts`), plus Cloudflare WAF rules on `/archetypes/*` cell links.
