// Share image for an archetype page: share, change, median list cost (in the request's currency:
// the page's og:image URL carries `cur=usd`, lib/site.ts) and its key cards.
import { SITE_HOST } from "@/lib/site";
import { monthRangeLabel } from "@/lib/dates";
import { pct } from "@/lib/format";
import { formatLabel, profile } from "@/lib/formats";
import { OG_SIZE, shareImage } from "@/lib/og";
import { money } from "@/lib/prices";
import { loadArchetype } from "./_lib/load";

export const dynamic = "force-dynamic";
export const alt = "Archetype: share, change and cost";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const data = await loadArchetype(params, Promise.resolve({})); // 404 for an unknown slug, like the page
  const { arch, share, cost, f } = data;
  const ch = share.change;
  const change =
    ch === null
      ? undefined
      : {
          dir: !share.significant || Math.abs(ch) < 0.05 ? ("flat" as const) : ch > 0 ? ("up" as const) : ("down" as const),
          text: `${ch >= 0.05 ? "+" : ch <= -0.05 ? "−" : "±"}${Math.abs(ch).toFixed(1)} pts`,
        };
  return shareImage({
    kicker: `${formatLabel(data.format)} archetype${share.rank ? ` · #${share.rank}` : ""}`,
    title: arch.name,
    facts: `${pct(share.share)} of decks${cost.median === null ? "" : ` · median list ${money(cost.median, data.currency)}`}`,
    change,
    cards: data.keyCards.map((k) => ({ name: k.card.name, image: k.card.image_normal })),
    footer: `${SITE_HOST} · ${monthRangeLabel(f.from, f.to)} · ${profile(data.format).sources}`,
  });
}
