// Share image for a deck page: archetype, placing, event and date, its player (the page's title already
// names them, as the source site does: app/privacy), and its most-copied spells as card images. The footer
// credits the deck's source; a TopDeck.gg deck in the words its Developer Terms ask for.
import { dateLabel } from "@/lib/dates";
import { formatLabel } from "@/lib/formats";
import { placeOf } from "@/lib/finishes";
import { OG_SIZE, shareImage, sourceCredit } from "@/lib/og";
import { SITE_HOST } from "@/lib/site";
import { loadDeck } from "./_lib/load";

export const dynamic = "force-dynamic";
export const alt = "Deck: archetype, placing and key cards";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { deck, cards, format } = await loadDeck((await params).id); // 404 for an unknown id, like the page
  // The most-copied main-deck spells (no lands), the pricier first among equal counts; one image per card.
  const seen = new Set<string>();
  const key = cards
    .filter((c) => c.board === "main" && !/\bLand\b/.test(c.type_line ?? ""))
    .sort((a, b) => b.qty - a.qty || (b.price ?? 0) - (a.price ?? 0))
    .filter((c) => !seen.has(c.name) && seen.add(c.name))
    .slice(0, 6);
  const place = placeOf(deck.rank_text, deck.players, deck.event);
  return shareImage({
    kicker: `${formatLabel(format)} deck${deck.platform === "mtgo" ? " · MTGO" : ""} · ${dateLabel(deck.date)}`,
    title: deck.archetype ?? "Unclassified",
    facts: `${deck.player ? `${deck.player} · ` : ""}${place} at ${deck.event ?? "an event"}`,
    cards: key.length ? key.map((c) => ({ name: c.name, image: c.image_normal })) : undefined,
    footer: `${SITE_HOST} · ${sourceCredit([deck.source, deck.list_source])}`,
  });
}
