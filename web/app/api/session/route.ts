// POST /api/session: issues the short-lived HttpOnly browser session cookie (lib/browser-token.ts)
// to browsers that execute the site's JS and complete a same-origin JSON POST. Zero PII, zero SQL.
import { limitRequest } from "@/lib/api-limits";
import { browserCookieHeader, issueBrowserToken } from "@/lib/browser-token";
import { sameOriginJsonPost } from "@/lib/same-origin-post";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const refused = sameOriginJsonPost(request, SITE_URL); // 403 unless JSON from this site's own pages
  if (refused) return refused;
  const limited = limitRequest("session", request); // 429 past the per-address budget
  if (limited) return limited;
  const token = issueBrowserToken();
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": browserCookieHeader(token), "cache-control": "no-store" },
  });
}
