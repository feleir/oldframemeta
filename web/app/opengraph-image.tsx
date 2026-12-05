// Share image for the site (and every page without its own): the current meta snapshot. A filtered home
// or /archetypes link points here with its kept filters (lib/meta-preview.ts: `?from=…&rules=xpoint…`,
// passed in by proxy.ts as a header, since image routes get no search params): then the bars are that
// view's, and the kicker and facts name it.
import { headers } from "next/headers";
import { SITE_HOST } from "@/lib/site";
import { monthRangeLabel } from "@/lib/dates";
import { parseFilters } from "@/lib/filters";
import { formatLabel, profile } from "@/lib/formats";
import { imageQualifiers, rangeWords } from "@/lib/meta-preview";
import { imageView, metaSummary } from "@/lib/meta-preview-data";
import { currentFormat } from "@/lib/mode";
import { OG_SIZE, shareImage, sourcesCredit } from "@/lib/og";
import { dataMonths } from "@/lib/queries";
import { OG_QUERY_HEADER } from "@/lib/share-links";

export const dynamic = "force-dynamic";
export const alt = "Old Frame Meta: the most played archetypes right now";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  // Drawn for the request's format: the URL carries `?format=` (app/layout.tsx), the cookie otherwise.
  const fmt = await currentFormat();
  const footer = `${SITE_HOST} · ${sourcesCredit(profile(fmt).sources)}`;
  const filtered = await imageView((await headers()).get(OG_QUERY_HEADER) ?? "");
  if (filtered) {
    const { view, cf, first } = filtered;
    const s = await metaSummary(view.f, cf, first, true);
    const kicker = [formatLabel(fmt), ...imageQualifiers(view)].join(" · ");
    const range = view.explicitRange ? monthRangeLabel(view.f.from, view.f.to) : rangeWords(view).replace(/^l/, "L");
    return shareImage({
      kicker,
      title: view.f.to < (await dataMonths()).last ? "What was winning" : "What is winning now",
      facts: `${range}${view.cards ? ` · ${s.archetypes} archetypes` : ""} · ${s.decks.toLocaleString("en")} decks`,
      bars: s.rows.slice(0, 5).map((r) => ({ label: r.name, value: r.share, change: r.change })),
      footer,
    });
  }
  const { first, last } = await dataMonths();
  const f = parseFilters({}, first, last, fmt);
  const s = await metaSummary(f, null, first, true);
  return shareImage({
    kicker: `Old Frame Meta · ${formatLabel(fmt)}`,
    title: "What is winning now",
    facts: `${monthRangeLabel(f.from, f.to)} · ${s.decks.toLocaleString("en")} decks`,
    bars: s.rows.slice(0, 5).map((r) => ({ label: r.name, value: r.share, change: r.change })),
    footer,
  });
}
