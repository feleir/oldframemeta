/**
 * The lower half of the builder's Mana tab (ChecksTabs.tsx; ManaPanel.tsx above it): the list in numbers, from
 * lib/deck-stats.ts deckStats (Builder computes it on each change): counts by type, lands and spells, average mana
 * value, the curve (components/deck/Curve, beside the archetype's lists' average when compared with one) and, folded,
 * the chance to draw a 1- to 4-of by turn (hypergeometric). The price is the Checks tab's.
 *
 *   <DeckStats stats={deckStats(lines, cards)} lines={lines} cards={cards} avgCurve={data?.curve ?? null} />
 */
import Curve from "@/components/deck/Curve";
import { TURNS, type DeckStats as Stats } from "@/lib/deck-stats";
import { pct } from "@/lib/format";
import type { CardData, Line } from "@/lib/builder";
import CheckSection from "./CheckSection";
import { AltCostNote } from "./Checks";

/** A chance as a whole percent; "<1%" and ">99%" rather than a 0% or 100% that is not quite. */
const odds = (p: number) => (p > 0 && p < 0.005 ? "<1%" : p < 1 && p > 0.995 ? ">99%" : pct(p, 0));

export default function DeckStats({
  stats: s,
  lines,
  cards,
  avgCurve,
}: {
  stats: Stats;
  lines: Line[];
  cards: Map<string, CardData>;
  avgCurve: number[] | null; // the archetype's lists' average curve, when compared with one
}) {
  return (
    <div className="text-[14px]">
      
      <CheckSection title="The list">
        <p className="num">
          Main deck <b>{s.main}</b> · Sideboard <b>{s.side}</b>
        </p>
        <p className="num mt-0.5">
          Lands <b>{s.lands}</b> · Spells <b>{s.spells}</b>
          {s.main > 0 && <span className="text-muted"> ({pct(s.lands / s.main, 0)} lands)</span>}
        </p>
        <p className="num mt-0.5">
          Average mana value <b>{s.avgMv === null ? "–" : s.avgMv.toFixed(2)}</b> <span className="text-muted">(non-land cards)</span>
        </p>
        {s.unknownMv > 0 && <p className="text-[13px] text-muted">{s.unknownMv} without a known mana value yet, left out.</p>}
        {s.types.length > 0 && (
          <dl className="num mt-2 grid grid-cols-[1fr_auto] gap-x-4 border-t border-line pt-1">
            {s.types.map((t) => (
              <div key={t.group} className="contents">
                <dt className="text-ink-2">{t.group}</dt>
                <dd className="text-right font-semibold">{t.count}</dd>
              </div>
            ))}
          </dl>
        )}
      </CheckSection>

      <CheckSection title="Curve">
        <Curve curve={s.curve} avg={avgCurve} caption="Non-land main-deck cards by mana value" />
        <AltCostNote lines={lines} cards={cards} />
      </CheckSection>

      {s.draws && (
        <CheckSection title="Drawing a card by turn">
          <details className="plain">
          <summary className="min-h-11 cursor-pointer content-center text-ink-2">The chance to have seen at least one copy of a card, by copies played</summary>
          {(["play", "draw"] as const).map((k) => (
            <table key={k} className="num mt-2 w-full text-[13.5px]">
              <caption className="text-left font-semibold text-ink">On the {k}</caption>
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="text-left font-normal">
                    Copies
                  </th>
                  {TURNS.map((t) => (
                    <th key={t} scope="col" className="text-right font-normal">
                      <span aria-hidden="true">T{t}</span>
                      <span className="sr-only">Turn {t}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.draws![k].map((r) => (
                  <tr key={r.copies} className="border-t border-line">
                    <th scope="row" className="py-0.5 text-left font-normal">
                      {r.copies}-of
                    </th>
                    {r.p.map((p, i) => (
                      <td key={i} className="text-right">
                        {odds(p)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <p className="mt-1.5 text-[12.5px] text-muted">
            In {s.main} cards: 7 seen on turn 1 on the play, 8 on the draw, one more each turn; no mulligans, no extra draws.
          </p>
          </details>
        </CheckSection>
      )}

    </div>
  );
}
