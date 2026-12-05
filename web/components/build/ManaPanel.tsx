"use client";

/**
 * The top of the builder's Mana tab (ChecksTabs.tsx), on lib/mana-odds.ts manaOdds (Builder computes it on each change
 * and for the turn order picked here): land drops on turns 1–4, the lands of an opening seven, the chance to cast each
 * mana value's spells on curve (lands and colours), and per colour the sources beside the most any spell asks for.
 * DeckStats.tsx (the list's numbers, the curve, draw odds) follows it in the same tab.
 *
 *   <ManaPanel odds={manaOdds(lines, cards, onDraw)} onDraw={onDraw} onTurn={setOnDraw} />
 *
 * Bars are drawn under the figures (aria-hidden); the figures are the text. Low chances turn the warning colour
 * (under LOW), the rest stay ink: these are odds about this list, not a verdict on it.
 */
import Segmented from "@/components/ui/Segmented";
import ManaSymbol from "@/components/ui/ManaSymbol";
import { COLOUR_TIGHT, type ManaOdds } from "@/lib/mana-odds";
import CheckSection from "./CheckSection";

/** A chance as a whole percent; "<1%" and ">99%" rather than a 0% or 100% that is not quite. */
export const odds = (p: number) => (p > 0 && p < 0.005 ? "<1%" : p < 1 && p > 0.995 ? ">99%" : `${Math.round(p * 100)}%`);
/** Under this, a land drop or a curve figure reads in the warning colour. */
export const LOW = 0.6;

const COLOUR_NAME = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" } as const;
const VERDICT = { enough: "Enough", tight: "Tight", short: "Short" } as const;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function Bar({ p }: { p: number }) {
  return (
    <span aria-hidden="true" className="block h-2.5 overflow-hidden rounded-[2px] bg-sunken">
      <span className={`block h-full ${p < LOW ? "bg-down" : "bg-ink-2"}`} style={{ width: `${Math.round(p * 100)}%` }} />
    </span>
  );
}

export default function ManaPanel({ odds: m, onDraw, onTurn }: { odds: ManaOdds | null; onDraw: boolean; onTurn: (draw: boolean) => void }) {
  if (!m) {
    return (
      <CheckSection title="Mana">
        <p className="text-muted">Add cards to the main deck to see its land drops and its chances on curve.</p>
      </CheckSection>
    );
  }
  const turnWord = onDraw ? "on the draw" : "on the play";
  return (
    <div className="text-[14px]">
      <h2 className="sr-only">Mana</h2>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <p className="num">
          <b>{plural(m.lands, "land")}</b> <span className="text-muted">of {m.deck}</span>
        </p>
        <Segmented
          as="button"
          label="Turn order"
          options={[
            { label: "On the play", active: !onDraw, onClick: () => onTurn(false) },
            { label: "On the draw", active: onDraw, onClick: () => onTurn(true) },
          ]}
        />
      </div>

      <CheckSection title="Land drops on time">
        <ul>
          {m.drops.map((d) => (
            <li key={d.turn} className="num grid grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-2 py-0.5">
              <span>Turn {d.turn}</span>
              <Bar p={d.p} />
              <b className={`text-right font-semibold ${d.p < LOW ? "text-down" : ""}`}>{odds(d.p)}</b>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-[12.5px] text-muted">
          The chance to have played a land every turn up to that one, {turnWord}, with no mulligan.
        </p>
      </CheckSection>

      <CheckSection title="Opening seven">
        <div aria-hidden="true" className="num flex h-6 overflow-hidden rounded-[3px] text-[12px]">
          <span className="flex items-center justify-center bg-down-bg text-down" style={{ width: `${m.opening.few * 100}%` }}>
            {m.opening.few >= 0.1 ? odds(m.opening.few) : ""}
          </span>
          <span className="flex items-center justify-center bg-up-bg text-up" style={{ width: `${m.opening.keep * 100}%` }}>
            {odds(m.opening.keep)}
          </span>
          <span className="bg-down-bg" style={{ width: `${m.opening.many * 100}%` }} />
        </div>
        <p className="num mt-1.5 text-ink-2">
          <b className="text-up">{odds(m.opening.keep)}</b> with 2–5 lands · {odds(m.opening.few)} with 0–1 · {odds(m.opening.many)} with 6–7
        </p>
      </CheckSection>

      {m.curve.length > 0 && (
        <CheckSection title="Casting on curve">
          <ul>
            {m.curve.map((c) => (
              <li key={c.mv} className="flex items-baseline justify-between gap-3 border-b border-line py-1 last:border-b-0">
                <span className="min-w-0">
                  {c.mv}-drops <span className="text-muted">({c.cards})</span> on turn {c.mv}
                  {c.hardest && (
                    <span className="block text-[12.5px] text-muted">
                      {c.hardest.name}, {c.hardest.cost}: {odds(c.hardest.p)}
                    </span>
                  )}
                </span>
                <b className={`num shrink-0 font-semibold ${c.p < LOW ? "text-down" : ""}`}>{odds(c.p)}</b>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12.5px] text-muted">
            On its turn, enough lands and enough of them making each colour in the cost ({turnWord}; copies weighted). Lands only: mana creatures
            and artifacts are not counted, and a dual land counts for both its colours.
          </p>
        </CheckSection>
      )}

      {m.colours.length > 0 && (
        <CheckSection title="Colours">
          <ul>
            {m.colours.map((c) => (
              <li key={c.colour} className="flex items-start gap-2 border-b border-line py-1 last:border-b-0">
                <span className="mt-[3px]">
                  <ManaSymbol color={c.colour} size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  {COLOUR_NAME[c.colour]}: <b className="num">{plural(c.sources, "source")}</b>
                  <span className="block text-[12.5px] text-muted">
                    up to {c.colour.repeat(c.most)} asked ({c.card}): {odds(c.p)} to have it once the lands are there
                  </span>
                </span>
                <span className={`shrink-0 text-[13px] ${c.verdict === "enough" ? "text-up" : c.p < COLOUR_TIGHT ? "text-down" : "text-ink-2"}`}>
                  {VERDICT[c.verdict]}
                </span>
              </li>
            ))}
          </ul>
        </CheckSection>
      )}
    </div>
  );
}
