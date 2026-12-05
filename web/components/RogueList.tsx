/**
 * Rogue top-8 finishes as a compact list: placing, archetype (its page), player (the deck on
 * its source site), list price (in `currency`, the one the finishes were priced in), event (on its
 * source site) and date; with `colors`, each list's colour pips; with `notes`, a line per finish (the
 * deck search's copies of the searched cards); with `compareForm`, a checkbox per list for /compare. The price
 * link (the deck) covers the row (DeckLink `stretch`); the archetype, event and tick box sit above it.
 *   <RogueList finishes={data.finishes.slice(0, 5)} query={filtersQuery(f)} currency={f.currency} />
 */
import { Approx } from "@/components/ui/Glyph";
import Link from "next/link";
import DeckLink, { ROW_ABOVE } from "@/components/DeckLink";
import { CompareCheck } from "@/components/CompareCheck";
import ColorPips from "@/components/ui/ColorPips";
import type { Currency } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { money } from "@/lib/prices";
import type { GameFormat } from "@/lib/formats";
import type { Finish } from "@/lib/queries";
import { placeOf } from "@/lib/finishes";
import { archetypePath } from "@/lib/routes";
import { slugify } from "@/lib/slug";

export default function RogueList({
  finishes,
  query = "",
  currency = "eur",
  format = "premodern",
  colors,
  notes,
  compareForm,
}: {
  finishes: Finish[];
  notes?: Map<number, string>; // per finish id, a line under it
  compareForm?: string; // the CompareForm's id: a checkbox per finish with a card list
  colors?: Map<number, string>; // per finish (deck id), its colours (the owner's, else its list's: app/rogue), shown as pips
  query?: string;
  currency?: Currency;
  format?: GameFormat; // deck links open in this format
}) {
  return (
    <ul className="divide-y divide-line">
      {finishes.map((x) => (
        <li key={x.id} className={`relative grid gap-x-3 py-2 text-sm ${compareForm ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]"}`}>
          {compareForm && (
            <span className="row-span-3 -my-1 self-start">
              {x.lid !== null && <CompareCheck form={compareForm} id={x.id} label={`${x.player || "Unknown player"}'s ${x.archetype ?? "list"}`} />}
            </span>
          )}
          <span className="min-w-0">
            <Link prefetch={false} className={`link font-semibold ${ROW_ABOVE}`} href={archetypePath(slugify(x.archetype ?? "Unclassified"), query)}>
              {x.archetype ?? "Unclassified"}
            </Link>{" "}
            {colors?.has(x.id) && <ColorPips colors={colors.get(x.id)} size={14} />}{" "}
            <span className="text-ink-2">
              · {placeOf(x.rank_text, x.players, x.event)}
            </span>
          </span>
          <span className="num text-right">
            {x.cheapest !== null ? (
              <DeckLink id={x.lid !== null ? x.id : undefined} format={format} url={x.url} source={x.source} className="link font-medium" stretch>
                {x.missing ? <Approx label="about " className="self-center" /> : null}
                {money(x.cheapest, currency)}
              </DeckLink>
            ) : (
              <DeckLink id={x.lid !== null ? x.id : undefined} format={format} url={x.url} source={x.source} className="link text-[13px]" stretch>
                deck
              </DeckLink>
            )}
          </span>
          <span className="col-span-2 truncate text-xs text-muted" title={x.event ?? ""}>
            {x.player || "Unknown player"} ·{" "}
            {x.event_url ? (
              <a href={x.event_url} target="_blank" rel="noopener noreferrer" className={`${ROW_ABOVE} hover:underline`}>
                {x.event}
              </a>
            ) : (
              x.event
            )}{" "}
            · {dateLabel(x.date)}
          </span>
          {notes?.get(x.id) && <span className="col-span-2 text-[13px] text-ink-2">{notes.get(x.id)}</span>}
        </li>
      ))}
    </ul>
  );
}
