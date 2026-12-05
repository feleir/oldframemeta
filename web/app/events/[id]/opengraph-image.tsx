// Share image for an event page: name, date, players, where (or MTGO), the rule set in Old School, and its
// field by archetype as the share of the decks recorded. No player names. The footer credits the event's
// sources; a TopDeck.gg event in the words its Developer Terms ask for.
import { dateLabel } from "@/lib/dates";
import { fieldBreakdown, whereLabel } from "@/lib/events";
import { RULES_FILTER_OPTIONS } from "@/lib/filters";
import { plural } from "@/lib/format";
import { formatLabel } from "@/lib/formats";
import { OG_SIZE, shareImage, sourceCredit } from "@/lib/og";
import { SITE_HOST } from "@/lib/site";
import { loadEvent } from "./_lib/load";

export const dynamic = "force-dynamic";
export const alt = "Event: field by archetype";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { event, decks, format } = await loadEvent((await params).id); // 404 for an unknown id, like the page
  const rules = RULES_FILTER_OPTIONS.find((r) => r.key === event.ruleset)?.label;
  // Five rows under a one-line name, four under a two-line one (lib/og.tsx sets long names at ~40 characters a line).
  const field = fieldBreakdown(decks).slice(0, (event.name ?? "").length > 40 ? 4 : 5);
  return shareImage({
    kicker: [`${formatLabel(format)} event`, whereLabel(event), rules].filter(Boolean).join(" · "),
    title: event.name ?? "Unnamed event",
    facts: [dateLabel(event.date), event.players ? plural(event.players, "player") : null, plural(decks.length, "deck") + " recorded"].filter(Boolean).join(" · "),
    bars: field.length ? field.map((r) => ({ label: r.archetype ?? "Unclassified", value: r.share })) : undefined,
    barsCaption: field.length ? "Share of the decks recorded" : undefined,
    footer: `${SITE_HOST} · ${sourceCredit([event.source, ...event.twins.map((t) => t.source)])}`,
  });
}
