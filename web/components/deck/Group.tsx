import type { ReactNode } from "react";

/**
 * One group of a deck list (Creatures, Spells, Lands, Sideboard): a serif title with the card count on the
 * right over an ink rule, then the rows (`<li>`s) as children.
 *
 *   <DeckGroup title="Creatures" count={14}>{rows}</DeckGroup>
 *
 * Used by the deck page (app/decks/[id]) and the builder's list (components/build/DeckList.tsx), which drew it
 * twice.
 */
export default function DeckGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="flex items-baseline justify-between border-b border-rule pb-1">
        <span className="font-serif text-lead font-semibold">{title}</span>
        <span className="num text-small text-muted">{count}</span>
      </h3>
      <ul>{children}</ul>
    </div>
  );
}
