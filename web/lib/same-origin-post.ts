// The check in front of the site's own JSON writes (app/api/suggest, app/api/submit-event): a POST must
// be `Content-Type: application/json` and come from a page of this site (its Origin is SITE_URL's, or
// the request's own host's), else 403. A JSON body cannot be sent cross-site without a CORS preflight,
// which this site never answers, and the Origin check refuses what a browser sends from another site
// (an HTML form posts text/plain or form data, and its Origin is that site's). Pure; unit-tested in
// lib/__tests__/same-origin-post.test.ts.

/** null when the request may go on; otherwise the 403 to answer. */
export function sameOriginJsonPost(req: Pick<Request, "headers">, siteUrl: string): Response | null {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return forbidden();
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return forbidden();
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return forbidden();
  }
  if (o.origin === new URL(siteUrl).origin) return null;
  const host = req.headers.get("host");
  if (host && (o.protocol === "https:" || o.protocol === "http:") && o.host === host.toLowerCase()) return null;
  return forbidden();
}

function forbidden(): Response {
  return Response.json({ error: "Forbidden." }, { status: 403, headers: { "cache-control": "no-store" } });
}
