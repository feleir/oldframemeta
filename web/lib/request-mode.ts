// What proxy.ts decides for a request, as a pure function so the page cache (lib/page-cache.ts),
// which answers some requests before Next.js sees them, decides the same: the canonical-host
// redirect, the game format and price currency, the cookies to set, and the canonical Link header
// of filtered views. Unit-tested in lib/__tests__/request-mode.test.ts.
//
// Format: `?format=` for this request only, else the format of the page the visitor came from on
// this site (its Referer's `?format=`), else the visitor's own choice (the `fmt` cookie, which only
// the format switch writes, or components/site/FormatOffer.tsx's "Stay in Old School": components/site/FormatSwitch.tsx), else Premodern. Following a link never
// changes the remembered choice: until 16 Nov 2026 `?format=` set a year-long cookie, so one Old
// School link made every bare Premodern link (/archetypes/burn) open in Old School. That cookie was
// called `format`; it is ignored now (it cannot tell a choice from a link followed).
// Currency and CE: `?cur=` / `?ce=` set their cookies on a page (display choices, each with a select of its
// own: components/site/CurrencySwitch.tsx), else Accept-Language for the currency, then the format's own when
// it has no prices in that one. On /api/* they decide that answer only and never set a cookie: the browser's
// own background fetches name a currency (the table view asks card types in EUR, Budget the prices it shows),
// and a fetch must not change what the visitor chose.
import { canonicalHost } from "./canonical";
import { currencyFromAcceptLanguage, isCurrency, type Currency } from "./currency";
import { asFormat, formatCurrency, parseFormat, profile, type GameFormat } from "./formats";
import { inFormat } from "./routes";

/** The visitor's chosen format: written by the format switch or the Old School offer (client side), read here. */
export const FORMAT_COOKIE = "fmt";
export const CURRENCY_COOKIE = "currency";
export const CE_COOKIE = "ce";
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // one year

export interface RequestFacts {
  host: string | null;
  pathname: string;
  search: string; // "" or "?…"
  cookie: (name: string) => string | undefined;
  acceptLanguage: string | null;
  referer?: string | null; // the page the request comes from: a link inside the site keeps that page's format
}

export interface RequestMode {
  redirect: string | null; // absolute URL on the canonical host (308)
  format: GameFormat;
  currency: Currency;
  ce: boolean; // Collectors' and International Edition count in prices (`?ce=0|1`, the `ce` cookie, else the format's default)
  setCookies: [string, string][]; // [name, value] to store for a year (pages only, never /api/*)
  link: string | null; // the canonical Link header value
  /**
   * The visitor's choices this answer was made under, "<format>.<currency chosen or "">.<ce chosen or "">" (proxy.ts
   * `x-ofm-mode`): the service worker shows a kept deck page only under the same (public/sw-rules.js modeKey and
   * expectedMode compute the same string from the request and the cookies).
   */
  choices: string;
}

export function requestMode(r: RequestFacts, siteHost: string, siteUrl: string): RequestMode {
  const params = new URLSearchParams(r.search);
  // www. and *.fly.dev go to the canonical domain (lib/canonical.ts), keeping path and query.
  const target = canonicalHost(r.host, siteHost);
  const redirect = target && r.pathname !== "/api/health" ? `https://${target}${r.pathname}${r.search}` : null;
  const param = params.get("format");
  const asked = parseFormat(param);
  const formatCookie = r.cookie(FORMAT_COOKIE);
  const format: GameFormat = asked ?? refererFormat(r.referer ?? null, r.host, siteHost) ?? asFormat(formatCookie);
  const curParam = params.get("cur");
  const curAsked = isCurrency(curParam) ? curParam : null;
  const curCookie = r.cookie(CURRENCY_COOKIE);
  const chosen: Currency = curAsked ?? (isCurrency(curCookie) ? curCookie : currencyFromAcceptLanguage(r.acceptLanguage));
  const ceParam = params.get("ce");
  const ceAsked = ceParam === "1" || ceParam === "0" ? ceParam : null;
  const ceCookie = r.cookie(CE_COOKIE);
  const ceOffer = profile(format).collectorsEdition;
  const ceChoice = ceAsked ?? ceCookie;
  const ce = !!ceOffer && (ceChoice === "1" || (ceChoice !== "0" && ceOffer.default));
  // A format without complete prices in the chosen currency shows its own (lib/formats.ts); the cookie keeps the choice.
  const currency = formatCurrency(format, chosen, ce);
  // Filtered views, and Old School pages reached without `?format=oldschool`, name their canonical page
  // (the path, plus ?format=oldschool for Old School), so search engines index one URL per page rather
  // than every filter combination (app/robots.ts).
  let link: string | null = null;
  if (((r.search && r.search !== "?") || format === "oldschool") && !r.pathname.startsWith("/api/")) {
    link = `<${siteUrl}${inFormat(r.pathname, format)}>; rel="canonical"`;
  }
  const choices = `${format}.${curAsked ?? (isCurrency(curCookie) ? curCookie : "")}.${ceAsked ?? (ceCookie === "1" || ceCookie === "0" ? ceCookie : "")}`;
  const setCookies: [string, string][] = [];
  if (isApiPath(r.pathname)) return { redirect, format, currency, ce, setCookies, link, choices };
  if (curAsked && curCookie !== curAsked) setCookies.push([CURRENCY_COOKIE, curAsked]);
  if (ceAsked && ceCookie !== ceAsked) setCookies.push([CE_COOKIE, ceAsked]);
  return { redirect, format, currency, ce, setCookies, link, choices };
}

/** An API route (its answers never set the visitor's choices). */
export const isApiPath = (pathname: string) => pathname === "/api" || pathname.toLowerCase().startsWith("/api/");

/** The `?format=` of a Referer on this site (the request's own host, or the canonical one); null otherwise. */
export function refererFormat(referer: string | null, host: string | null, siteHost: string): GameFormat | null {
  if (!referer) return null;
  try {
    const u = new URL(referer);
    if (u.host !== host && u.host !== siteHost && u.host !== `www.${siteHost}`) return null;
    const f = u.searchParams.get("format");
    return parseFormat(f);
  } catch {
    return null;
  }
}

/** A query string with anything but the format and price choices (they only pick the schema and columns). */
export function filteredQuery(url: string): boolean {
  const q = url.indexOf("?");
  if (q < 0) return false;
  for (const k of new URLSearchParams(url.slice(q + 1)).keys()) if (k !== "format" && k !== "cur" && k !== "ce" && k !== "_rsc") return true;
  return false;
}

/** The URL with only the format and price choices kept (the page a filtered link opens without its filters). */
export function unfilteredUrl(url: string): string {
  const q = url.indexOf("?");
  if (q < 0) return url;
  const keep = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(url.slice(q + 1))) if (k === "format" || k === "cur" || k === "ce") keep.append(k, v);
  const qs = keep.toString();
  return `${url.slice(0, q)}${qs ? `?${qs}` : ""}`;
}
