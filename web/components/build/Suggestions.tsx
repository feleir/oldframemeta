"use client";

/**
 * The builder's Suggestions tab (ChecksTabs.tsx): everything the archetype's lists suggest, in one place beside the
 * list rather than in it. In order: the core cards this main deck leaves out (lib/builder.ts staples, CORE_SHARE+ of
 * the lists; the list itself only says, under each group, how many there are), the flex slots, cheaper swaps and the
 * sideboard plan (Advice.tsx). One tap adds a card; nothing here changes the list by itself.
 *
 *   <Suggestions staples={checks.staples} advice={advice} ctx={adviceCtx} />
 */
import CardLink from "@/components/CardLink";
import type { Staples } from "@/lib/builder";
import { pct } from "@/lib/format";
import { CORE_SHARE } from "@/lib/thresholds";
import { CheaperSwaps, FlexSlots, SideboardPlan, type AdviceContext } from "./Advice";
import CheckSection from "./CheckSection";
import type { AdviceResult } from "./useAdvice";

/** The count after the tab's name: core cards left out, flex slots and swaps on offer. */
export function suggestionCount(staples: Staples | null, advice: AdviceResult): number {
  const core = staples && !staples.thin ? staples.missing.length : 0;
  return core + advice.flex.length + advice.swaps.filter((s) => s.alts.length).length;
}

export default function Suggestions({ staples, advice, ctx }: { staples: Staples | null; advice: AdviceResult; ctx: AdviceContext }) {
  const { data } = ctx;
  const total = data?.lists ?? 0;
  return (
    <div className="text-[14px]">
      <h2 className="sr-only">Suggestions</h2>
      {data && staples && (
        <CheckSection title="Core cards you left out">
          {staples.missing.length === 0 ? (
            <p className="text-muted">
              Every card in {pct(CORE_SHARE, 0)}+ of the {total} {data.name} lists is in this main deck.
            </p>
          ) : (
            <>
              <p className="text-ink-2">
                In {pct(CORE_SHARE, 0)}+ of the {total} {data.name} lists, not in this main deck{staples.thin ? " (fewer lists than the checks need: a hint)" : ""}:
              </p>
              <ul className={`mt-1 ${staples.thin ? "opacity-70" : ""}`}>
                {staples.missing.map((m) => (
                  <li key={m.key} className="flex items-center justify-between gap-2 border-b border-line py-0.5">
                    <span className="min-w-0">
                      <CardLink name={m.name} format={ctx.format} image={ctx.cards.get(m.key)?.image ?? null} className="font-semibold" />{" "}
                      <span className="num text-[13px] text-muted">
                        · {m.lists} of {total} lists, usually {m.usual}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn min-h-11 shrink-0 px-3 text-[13px]"
                      onClick={() => ctx.onAdd({ key: m.key, name: m.name }, "main", m.usual)}
                      aria-label={`Add ${m.usual} ${m.name}: ${m.lists} of ${total} lists play it`}
                    >
                      + {m.usual}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CheckSection>
      )}
      <FlexSlots advice={advice} ctx={ctx} />
      {data && <CheaperSwaps advice={advice} ctx={ctx} />}
      {data && <SideboardPlan advice={advice} ctx={ctx} />}
    </div>
  );
}
