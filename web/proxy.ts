// Game format and price currency for each request (lib/mode.ts): `?format=oldschool|premodern`
// for this request, else the format of the site page linking here, else the `fmt` cookie the format
// switch writes (a link never changes it); `?cur=usd|eur` sets the `currency` cookie on a page (never on /api/*), and without either the browser's
// Accept-Language decides (a US region tag means USD, lib/currency.ts). The page reads them
// from the `x-format` and `x-currency` request headers.
// The decisions themselves are lib/request-mode.ts, shared with the page cache (lib/page-cache.ts).
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_MAX_AGE, requestMode } from "./lib/request-mode";
import { hashInPath } from "./lib/builder";
import { isShareImagePath, OG_QUERY_HEADER } from "./lib/share-links";
import { SITE_HOST, SITE_URL } from "./lib/site";

const COOKIE_OPTS = { path: "/", maxAge: COOKIE_MAX_AGE, sameSite: "lax", secure: process.env.NODE_ENV === "production" } as const;

export function proxy(request: NextRequest) {
  // A deck builder link whose "#" an app encoded as %23: its fragment came to the server, so send it back as one.
  const fragment = hashInPath(request.nextUrl.pathname + request.nextUrl.search);
  if (fragment) return NextResponse.redirect(new URL(fragment, request.url), 308);
  const mode = requestMode(
    {
      host: request.headers.get("host"),
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      cookie: (name) => request.cookies.get(name)?.value,
      acceptLanguage: request.headers.get("accept-language"),
      referer: request.headers.get("referer"),
    },
    SITE_HOST,
    SITE_URL,
  );
  if (mode.redirect) return NextResponse.redirect(mode.redirect, 308);
  const headers = new Headers(request.headers);
  headers.set("x-format", mode.format);
  headers.set("x-currency", mode.currency);
  headers.set("x-ce", mode.ce ? "1" : "0");
  // Share image routes get no search params (Next.js passes them only `params`): the site's meta image reads
  // its filters from this header (app/opengraph-image.tsx). Never taken from the client.
  if (isShareImagePath(request.nextUrl.pathname)) headers.set(OG_QUERY_HEADER, request.nextUrl.search);
  else headers.delete(OG_QUERY_HEADER);
  const response = NextResponse.next({ request: { headers } });
  if (mode.link) response.headers.set("Link", mode.link);
  // The visitor's choices this page was made under (format, currency, CE), so the service worker shows a kept deck
  // page only under the same ones (public/sw-rules.js expectedMode works out the same string from the cookies).
  response.headers.set("x-ofm-mode", mode.choices);
  // Pages only: on /api/* the mode is the URL's for that answer, and no cookie is set (lib/request-mode.ts).
  // Pages only: on /api/* the mode is the URL's for that answer alone (lib/request-mode.ts sets no cookie there).
  for (const [name, value] of mode.setCookies) response.cookies.set(name, value, COOKIE_OPTS);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.webmanifest|sw.js|sw-rules.js|icons/|fonts/).*)"],
};
