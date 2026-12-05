/**
 * Link to a deck. With `id`, the deck's page on this site (app/decks/[id]: the list with prices,
 * how it compares with its archetype, the same event); without, the deck on its source site
 * (tcdecks.net / MTGTop8) in a new tab.
 *
 *   <DeckLink id={d.id} format={format} url={d.url} source={d.source}>Burn</DeckLink>
 * Without an id or a URL the children render as plain text. The anchor is a 24 px tall box (WCAG
 * 2.5.8 target size) that grows upwards into the row's padding, so the text keeps its place and
 * the line below (event name, another link) is not overlapped.
 *
 * `stretch`: the link covers its whole result row (a ::after over the nearest positioned ancestor, the row's
 * `relative` <li>), so a tap anywhere on the row opens the deck while the row keeps one deck link for screen
 * readers. Other controls in the row (the compare tick box, archetype and event links) sit above it with
 * ROW_ABOVE. Why: on phones only the player's name opened the deck, a small target in a tall row.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { Arrow } from "@/components/ui/Glyph";
import type { GameFormat } from "@/lib/formats";
import { sourceLabel } from "@/lib/format";
import { deckPath } from "@/lib/routes";

const STRETCH = "after:absolute after:inset-0";
/** For the other links and controls in a row with a stretched DeckLink: above its overlay, so they stay tappable. */
export const ROW_ABOVE = "relative z-10";

export default function DeckLink({
  id,
  format = "premodern",
  url,
  source,
  children,
  className = "link",
  stretch = false,
}: {
  id?: number;
  format?: GameFormat;
  url: string | null;
  source: string;
  children: ReactNode;
  className?: string;
  stretch?: boolean;
}) {
  if (stretch) className = `${className} ${STRETCH}`;
  if (id !== undefined)
    return (
      <Link prefetch={false} href={deckPath(id, format)} className={`-mt-1 inline-flex min-h-6 items-end ${className}`} title="Open this deck: list, prices, comparison">
        {children}
      </Link>
    );
  if (!url) return <span>{children}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`-mt-1 inline-flex min-h-6 items-end ${className}`}
      title={`Open this deck on ${sourceLabel(source)}`}
    >
      {children}
      <Arrow dir="out" className="ml-0.5 self-center opacity-70" />
      <span className="sr-only"> (opens {sourceLabel(source)})</span>
    </a>
  );
}
