// One public address. When SITE_URL names a custom domain (https://oldframemeta.com), requests
// that arrive on its `www.` host or on the app's `*.fly.dev` host get a permanent redirect to the
// same path on the canonical host, so links, search results and share previews all use one URL.
// While SITE_URL is still the fly.dev address there is nothing to redirect. Pure, so it is
// unit-tested; proxy.ts applies it.

/** The host to redirect `host` to, or null when the request is already on the right host. */
export function canonicalHost(host: string | null | undefined, canonical: string): string | null {
  if (!host || !canonical || canonical.endsWith(".fly.dev")) return null;
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const c = canonical.toLowerCase();
  if (h === c) return null;
  if (h === `www.${c}` || h.endsWith(".fly.dev")) return c;
  return null; // internal addresses (health checks, localhost) are left alone
}
