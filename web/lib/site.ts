// The site's public address (links in copied summaries, feeds and share images), and the
// metadata that points at a share image.
import type { Metadata } from "next";
import type { Currency } from "./currency";
import type { GameFormat } from "./formats";

export const SITE_URL = (process.env.SITE_URL ?? "https://oldframemeta.fly.dev").replace(/\/$/, "");
/** The bare host (share-image footers); follows SITE_URL so a rename or custom domain changes it once. */
export const SITE_HOST = new URL(SITE_URL).host;

/**
 * og:image / twitter:image for a share-image route (app/opengraph-image.tsx or an archetype's).
 * The URL carries `?format=oldschool` in Old School and `cur=usd` in USD: unfurl bots fetch it
 * without the cookies. Set on every segment that has an opengraph-image file, else that file's
 * URL (no format) wins for pages in the segment.
 */
export function shareImageMeta(route: string, format: GameFormat, alt: string, currency: Currency = "eur"): Pick<Metadata, "openGraph" | "twitter"> {
  const p = new URLSearchParams();
  if (format === "oldschool") p.set("format", "oldschool");
  if (currency === "usd") p.set("cur", "usd");
  return shareImageAt(`${route}${p.size ? `?${p}` : ""}`, alt);
}

/** og:image / twitter:image for an image URL already written in full (a filtered view's, lib/meta-preview.ts). */
export function shareImageAt(url: string, alt: string): Pick<Metadata, "openGraph" | "twitter"> {
  return { openGraph: { images: [{ url, width: 1200, height: 630, alt }] }, twitter: { card: "summary_large_image", images: [url] } };
}
