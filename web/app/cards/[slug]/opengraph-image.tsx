// Share image for a card page: the card itself beside its play rate (and change), its cheapest price in
// the request's currency (the page's og:image URL carries `cur=usd`, lib/site.ts) and the archetypes
// playing it most, as the share of each one's lists.
import { monthRangeLabel } from "@/lib/dates";
import { pct } from "@/lib/format";
import { formatLabel } from "@/lib/formats";
import { OG_SIZE, shareImage } from "@/lib/og";
import { money } from "@/lib/prices";
import { SITE_HOST } from "@/lib/site";
import { loadCard } from "./_lib/load";

export const dynamic = "force-dynamic";
export const alt = "Card: play rate, price and the archetypes playing it";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const data = await loadCard(params, Promise.resolve({})); // 404 for an unknown slug, like the page
  const { card, range, prev, price, f } = data;
  const game = formatLabel(data.format);
  const rate = range.lists ? range.playing / range.lists : null;
  const prevRate = prev && prev.lists ? prev.playing / prev.lists : null;
  const d = rate !== null && prevRate !== null ? 100 * (rate - prevRate) : null;
  const change =
    d === null
      ? undefined
      : {
          dir: !data.significant || Math.abs(d) < 0.05 ? ("flat" as const) : d > 0 ? ("up" as const) : ("down" as const),
          text: `${d >= 0.05 ? "+" : d <= -0.05 ? "−" : "±"}${Math.abs(d).toFixed(1)} pts`,
        };
  const legality = data.format === "oldschool" ? card.oldschool : card.premodern;
  const cheapest = price?.cheapest ?? null;
  const facts = [
    rate === null ? `No ${game} lists` : rate === 0 ? `In no ${game} lists` : `In ${pct(rate, rate < 0.01 ? 1 : 0)} of ${game} lists`,
    cheapest === null ? null : `from ${money(cheapest, data.currency)}`,
  ].filter(Boolean);
  const top = data.uses.filter((u) => u.arch.id !== null && u.lists >= 5).slice(0, card.name.length > 18 ? 3 : 4);
  return shareImage({
    kicker: `${game} card${legality === "restricted" ? " · restricted" : legality === "banned" ? " · banned" : ""}`,
    title: card.name,
    facts: facts.join(" · "),
    change,
    hero: { name: card.name, image: card.image_normal },
    bars: top.length ? top.map((u) => ({ label: u.arch.name, value: u.playing / u.lists })) : undefined,
    barsCaption: top.length ? "Share of each archetype's lists" : undefined,
    barsScale: "full",
    footer: `${SITE_HOST} · ${monthRangeLabel(f.from, f.to)} · ${data.profile.sources}`,
  });
}
