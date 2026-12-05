/**
 * "What the field sides in against it" on the archetype page: for what the archetype is (its colours,
 * artifacts, graveyard…: lib/hate.ts hateTags), the share of the other archetypes' lists in the range
 * that play the cards aimed at it, then those cards. Placings data, not match results: it says what
 * to expect across the table, not how the games go. Each tag shows its SHOWN most played cards and the
 * rest behind "+N more" (a <details>, no script), so the cards on show account for the headline share.
 * Server component.
 *
 *   <FieldHate rows={hateRows(tags, uses, lists)} lists={lists} format={data.format} query={query} />
 */
import type { GameFormat } from "@/lib/formats";
import { pct } from "@/lib/format";
import type { HateRow } from "@/lib/hate";
import CardLink from "@/components/CardLink";
import Section from "@/components/ui/Section";

const SHOWN = 4;

export default function FieldHate({
  rows,
  lists,
  name,
  format,
  query,
  bare = false,
}: {
  rows: HateRow[];
  lists: number;
  name: string;
  format: GameFormat;
  query: string;
  bare?: boolean;
}) {
  if (!rows.length) return null;
  const card = (c: HateRow["cards"][number]) => (
    <li key={c.name} className="flex items-baseline justify-between gap-3 py-0.5 text-[14px]">
      <CardLink name={c.name} format={format} query={query} className="min-w-0 truncate" />
      <span className="num shrink-0 text-[13px] text-muted">
        {c.side >= 0.005 ? `${pct(c.side, 0)} side` : ""}
        {c.side >= 0.005 && c.main >= 0.005 ? " · " : ""}
        {c.main >= 0.005 ? `${pct(c.main, 0)} main` : ""}
      </span>
    </li>
  );
  const body = (
    <>
      <p className="mt-1 max-w-[75ch] text-[14px] text-ink-2">
        Of the other archetypes&apos; <span className="num">{lists.toLocaleString("en")}</span> lists in this range, those with a card aimed at what {name} is.
        Most of them come in from the sideboard after game one; land destruction ({format === "oldschool" ? "Strip Mine" : "Wasteland"}) is played main deck.
      </p>
      <ul className="mt-3 grid gap-x-10 gap-y-5 md:grid-cols-2">
        {rows.map((r) => (
          <li key={r.tag} className="min-w-0">
            <h3 className="flex items-baseline justify-between gap-3 border-b border-rule pb-1">
              <span className="font-serif text-[17px] font-semibold">{r.label}</span>
              <span className="num text-[14px]">
                <b>{pct(r.any, 0)}</b> <span className="text-muted">of lists</span>
              </span>
            </h3>
            <ul className="mt-1">{r.cards.slice(0, SHOWN).map(card)}</ul>
            {r.cards.length > SHOWN && (
              <details className="group">
                <summary className="link inline-flex min-h-8 cursor-pointer list-none items-center text-[13px] text-ink-2 pointer-fine:min-h-6 [&::-webkit-details-marker]:hidden">
                  <span className="group-open:hidden">+{r.cards.length - SHOWN} more</span>
                  <span className="hidden group-open:inline">Fewer</span>
                  <span className="sr-only"> {r.label.toLowerCase()} cards</span>
                </summary>
                <ul>{r.cards.slice(SHOWN).map(card)}</ul>
              </details>
            )}
          </li>
        ))}
      </ul>
      <p className="meta mt-3 text-[12px]">Which cards count is a hand-kept list; if one is missing, say so on the About page.</p>
    </>
  );
  if (bare) return <div className="pb-4 pt-1">{body}</div>;
  return (
    <Section id="hate-h" title="What the field brings against it" className="min-w-0">
      {body}
    </Section>
  );
}
