"use client";

/**
 * The builder's next steps, stacked in the Suggestions tab (Suggestions.tsx, in the rail and in the phone sheet), on
 * useAdvice's results (lib/builder-advice.ts):
 *
 *   <FlexSlots advice={advice} ctx={ctx} />        cards the lists vary on that this main deck does not play, one tap to add
 *   <SideboardPlan advice={advice} ctx={ctx} />    per most played archetype, the hosers aimed at it the lists sideboard; the field's hate
 *   <CheaperSwaps advice={advice} ctx={ctx} />     for the dearest cards, what the lists without them play instead, one tap to swap
 *
 * Wording stays descriptive, as in Checks: "N of M lists", coverage, never a matchup or a verdict.
 */
import { useState } from "react";
import CardLink from "@/components/CardLink";
import { withArrows } from "@/components/ui/Glyph";
import type { ArchData, CardData, Line } from "@/lib/builder";
import { SWAP_MIN_LISTS } from "@/lib/builder-advice";
import { HOSERS } from "@/lib/hate";
import type { Board } from "@/lib/cards";
import type { Currency } from "@/lib/currency";
import { pct } from "@/lib/format";
import type { GameFormat } from "@/lib/formats";
import { money } from "@/lib/prices";
import { CORE_SHARE, MIN_LISTS, UNUSUAL_SHARE } from "@/lib/thresholds";
import CheckSection from "./CheckSection";
import type { AdviceResult } from "./useAdvice";

/** What the next steps read and the actions they offer (Builder's state). */
export interface AdviceContext {
  data: ArchData | null;
  lines: Line[];
  cards: Map<string, CardData>;
  currency: Currency;
  format: GameFormat;
  dismissed: number; // flex slots hidden by the visitor
  onAdd: (card: { key: string; name: string }, board: Board, n: number) => void;
  onSwap: (from: { key: string; name: string }, to: { key: string; name: string }, qty: number) => void;
  onDismiss: (key: string, name: string) => void;
  onRestore: () => void;
}

/** How many flex slots show before "Show all". */
export const FLEX_SHOWN = 5;

const addBtn = "btn min-h-11 shrink-0 px-3 text-[13px]";
const smallBtn = "min-h-11 min-w-11 shrink-0 rounded-[4px] border border-line px-2 text-[13px] text-ink-2 hover:bg-sunken";

/** Without the archetype's numbers: what the tab needs. */
function NoData({ title }: { title: string }) {
  return (
    <CheckSection title={title}>
      <p className="text-muted">Pick an archetype under Checks (Compared with) to see what its lists do.</p>
    </CheckSection>
  );
}

const Thin = ({ n }: { n: number }) =>
  n < MIN_LISTS ? <p className="mt-1 text-[13px] text-muted">Fewer than {MIN_LISTS} lists: greyed, a hint at most.</p> : null;

export function FlexSlots({ advice, ctx }: { advice: AdviceResult; ctx: AdviceContext }) {
  const [all, setAll] = useState(false);
  const { data } = ctx;
  if (!data) return <NoData title="Flex slots" />;
  const total = data.lists;
  const shown = all ? advice.flex : advice.flex.slice(0, FLEX_SHOWN);
  const dim = total < MIN_LISTS ? "opacity-70" : "";
  return (
    <CheckSection title="Flex slots">
      <p className="mb-1 font-semibold">Cards many {data.name} lists play that yours doesn&apos;t.</p>
      <p className="text-ink-2">
        Cards in {pct(UNUSUAL_SHARE, 0)}–{pct(CORE_SHARE, 0)} of the {total} {data.name} lists that this main deck does not play
        {advice.flex.length ? ", most played first:" : "."}
      </p>
      <Thin n={total} />
      {advice.flex.length === 0 && <p className="mt-1 text-muted">This main deck already plays every one of them.</p>}
      <ul className={`mt-1 ${dim}`}>
        {shown.map((s) => (
          <li key={s.key} className="flex items-center justify-between gap-2 border-b border-line py-0.5">
            <span className="min-w-0">
              <CardLink name={s.name} format={ctx.format} image={ctx.cards.get(s.key)?.image ?? null} className="font-semibold" />{" "}
              <span className="num text-[13px] text-muted">
                · {s.lists} of {total} lists, usually {s.usual}
              </span>
              {s.rising && (
                <span className="ml-1 inline-block rounded-[3px] border border-line px-1 text-[12px] whitespace-nowrap text-ink-2" title="More lists play it in the last 4 weeks than in the 8 before, beyond chance (lib/recent.ts)">
                  picked up in the last 4 weeks
                </span>
              )}
            </span>
            <span className="flex shrink-0 gap-1">
              <button type="button" className={addBtn} onClick={() => ctx.onAdd(s, "main", s.usual)} aria-label={`Add ${s.usual} ${s.name}: ${s.lists} of ${total} lists play it`}>
                + {s.usual}
              </button>
              <button type="button" className={smallBtn} onClick={() => ctx.onDismiss(s.key, s.name)} aria-label={`Hide ${s.name} from the flex slots`} title="Hide">
                ×
              </button>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {advice.flex.length > FLEX_SHOWN && (
          <button type="button" className="btn btn-sm" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Show fewer" : `Show all ${advice.flex.length}`}
          </button>
        )}
        {ctx.dismissed > 0 && (
          <button type="button" className="btn btn-sm" onClick={ctx.onRestore}>
            Show the {ctx.dismissed} hidden
          </button>
        )}
      </div>
      {data.rising === null && data.format === "premodern" && total > 0 && (
        <p className="mt-1.5 text-[12.5px] text-muted">Too few lists in the last weeks to say what was picked up lately.</p>
      )}
    </CheckSection>
  );
}

export function SideboardPlan({ advice, ctx }: { advice: AdviceResult; ctx: AdviceContext }) {
  const { data } = ctx;
  if (!data) return <NoData title="Sideboard plan" />;
  const total = data.lists;
  const dim = total < MIN_LISTS ? "opacity-70" : "";
  const sideCount = ctx.lines.filter((l) => l.board === "side").reduce((a, l) => a + l.qty, 0);
  return (
    <>
      <CheckSection title="Sideboard plan">
        <p className="mb-1 font-semibold">What {data.name} lists side in against the most played decks, and what the field sides in against yours, with how often.</p>
        <p className="text-ink-2">
          For each of the most played decks in the range ({data.label}): the cards that are good against it, from a list we keep by hand; how many of the{" "}
          {total} {data.name} lists have them in the sideboard; and which ones your sideboard ({sideCount} cards) has. It counts cards in lists, not games
          won. Cards your lands can&apos;t cast are left out.
        </p>
        <Thin n={total} />
        {advice.plan.length === 0 && <p className="mt-1 text-muted">No other archetype has decks in the range.</p>}
        <ul className={`mt-1 ${dim}`}>
          {advice.plan.map((row) => {
            const covered = row.cards.filter((c) => c.here > 0).length;
            return (
              <li key={row.arch.slug} className="border-b border-line py-1.5">
                <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-semibold">{row.arch.name}</span>
                  <span className="num text-[13px] text-muted">
                    {pct(row.arch.share, 0)} of the field · this sideboard: {covered} of {row.cards.length}
                  </span>
                </p>
                <p className="text-[12.5px] text-muted">{row.aimed.length ? `Aimed at: ${row.aimed.join(", ").toLowerCase()}` : "No hoser of the list is aimed at it."}</p>
                {row.aimed.length > 0 && row.cards.length === 0 && <p className="text-[13px] text-muted">None of the lists sideboard them.</p>}
                <ul>
                  {row.cards.map((c) => (
                    <li key={c.name} className="flex min-h-11 items-center justify-between gap-2">
                      <span className="min-w-0 text-[13.5px]">
                        {c.name}{" "}
                        <span className="num text-muted">
                          · {c.lists} of {total} sideboards{c.lists ? `, usually ${c.usual}` : ""}
                        </span>
                        {c.offColour && <span className="num block text-[12.5px] text-[var(--down)]">no {[...c.offColour].join(", ")} sources in this deck</span>}
                      </span>
                      {c.here > 0 ? (
                        <span className="num inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold">
                          <svg
                            aria-hidden="true"
                            focusable="false"
                            viewBox="0 0 16 16"
                            className="h-3.5 w-3.5 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M3.5 8.5l3 3 6-7" />
                          </svg>
                          {c.here} here
                        </span>
                      ) : c.key ? (
                        <button
                          type="button"
                          className={addBtn}
                          onClick={() => ctx.onAdd({ key: c.key!, name: c.name }, "side", c.usual)}
                          aria-label={`Add ${c.usual} ${c.name} to the sideboard: ${c.lists} of ${total} sideboards play it`}
                        >
                          + {c.usual} side
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {row.offColour.length > 0 && (
                  <p className="text-[12.5px] text-muted">Left out, outside your deck&apos;s colours: {row.offColour.join(", ")}.</p>
                )}
              </li>
            );
          })}
        </ul>
      </CheckSection>
      <CheckSection title="What the field brings against it">
        {!advice.hate || advice.hate.rows.length === 0 ? (
          <p className="text-muted">
            {advice.hate?.tags.length ? "None of the other archetypes' lists play the hosers aimed at this list." : "Nothing in the hand-kept hoser list is aimed at this list yet."}
          </p>
        ) : (
          <>
            <p className="text-ink-2">
              Of the other archetypes&apos; {data.fieldHate.lists.toLocaleString("en")} lists in the range, those with a card aimed at what this list is (main deck
              or sideboard):
            </p>
            <ul className="mt-1">
              {advice.hate.rows.map((r) => (
                <li key={r.tag} className="border-b border-line py-1">
                  <span className="font-semibold">{HOSERS[r.tag].label}</span> <span className="num text-muted">· {pct(r.any, 0)}</span>
                  <span className="block text-[12.5px] text-muted">
                    {r.cards
                      .filter((c) => c.side + c.main >= 0.005)
                      .slice(0, 4)
                      .map((c) => `${c.name} ${pct(c.side + c.main, 0)}`)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-1.5 text-[12.5px] text-muted">
          What a list is, as the hosers see it: its colours (4+ copies of cards asking for one), then artifacts, enchantments, graveyard, creatures and non-basic
          lands by its main deck. The hosers are a hand-kept list.
        </p>
      </CheckSection>
    </>
  );
}

export function CheaperSwaps({ advice, ctx }: { advice: AdviceResult; ctx: AdviceContext }) {
  const { data, currency } = ctx;
  if (!data) return <NoData title="Cheaper swaps" />;
  const total = data.lists;
  return (
    <CheckSection title="Cheaper swaps">
      <p className="mb-1 font-semibold">Cheaper cards that lists like yours play instead.</p>
      <p className="text-ink-2">
        For this main deck&apos;s dearest cards still to buy: the cheaper cards the {data.name} lists without the card play more often than the lists with it,
        most cut from &ldquo;still to buy&rdquo; first.
      </p>
      {(advice.swapSkips.owned > 0 || advice.swapSkips.kept.length > 0) && (
        <p className="mt-1 text-[13px] text-muted">
          {[
            advice.swapSkips.owned > 0 ? `Left out: ${advice.swapSkips.owned} ${advice.swapSkips.owned === 1 ? "card" : "cards"} ticked “I own this”.` : "",
            advice.swapSkips.kept.length > 0 ? `Never swapped, as restricted or Power: ${advice.swapSkips.kept.join(", ")}.` : "",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      {advice.swaps.length === 0 && <p className="mt-1 text-muted">No priced cards still to buy in the main deck.</p>}
      <ul className="mt-1">
        {advice.swaps.map((s) => (
          <li key={s.key} className={`border-b border-line py-1.5 ${s.thin ? "opacity-70" : ""}`}>
            <p className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold">
                {s.qty} {s.name}
              </span>
              <span className="num text-[13px] text-ink-2">{money(s.cost, currency)}</span>
            </p>
            <p className="num text-[12.5px] text-muted">
              In {s.with} of {total} lists; {s.without} without it{s.thin && s.without > 0 ? ": a hint at most" : ""}.
            </p>
            {s.alts.length === 0 ? (
              <p className="text-[13px] text-muted">
                {s.without < SWAP_MIN_LISTS
                  ? `Too few lists without it to compare (${s.without}; ${SWAP_MIN_LISTS} needed).`
                  : s.with < SWAP_MIN_LISTS
                    ? `Too few lists with it to compare (${s.with}; ${SWAP_MIN_LISTS} needed).`
                    : "No cheaper card stands out in the lists without it."}
              </p>
            ) : (
              <ul>
                {s.alts.map((a) => (
                  <li key={a.key} className="flex min-h-11 items-center justify-between gap-2">
                    <span className="min-w-0 text-[13.5px]">
                      <CardLink name={a.name} format={ctx.format} image={ctx.cards.get(a.key)?.image ?? null} />{" "}
                      <span className="num text-muted">
                        {a.owned ? "you own it" : money(a.price, currency)} · {a.lists} of {s.without} lists without it ({a.withLists} of {s.with} with), usually{" "}
                        {a.usual} · cuts {money(a.saving, currency)} from still to buy
                      </span>
                      {a.drops.length > 0 && (
                        <span className="num block text-[12.5px] text-[var(--down)]">{withArrows(a.drops.map((d) => `${d.colour} sources ${d.from} → ${d.to}`).join(" · "))}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      className={addBtn}
                      onClick={() => ctx.onSwap({ key: s.key, name: s.name }, { key: a.key, name: a.name }, s.qty)}
                      aria-label={`Swap ${s.qty} ${s.name} for ${s.qty} ${a.name}, cutting ${money(a.saving, currency)} from still to buy${a.drops
                        .map((d) => `; ${d.colour} sources ${d.from} to ${d.to}`)
                        .join("")}`}
                    >
                      Swap
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[12.5px] text-muted">
        A swap trades the same number of copies. The lists without a card are a different mix of decks too: what they play more is a lead, not a like-for-like
        replacement. Cards in under {pct(UNUSUAL_SHARE, 0)} of all the {data.name} lists are not offered: the Staples check would call them unusual picks.
      </p>
      {data.priceNote && <p className="mt-1 text-[12.5px] text-muted">{data.priceNote}</p>}
    </CheckSection>
  );
}
