"use client";
/**
 * The archetype page's typical list against the player's cards (lib/still-to-pay.ts): "€X more to finish with your
 * cards" in Cost to build and Build it in steps, compact "Buy unowned" / "Copy remaining" / "My cards" actions, and
 * the owned copies marked in the step list. The provider takes the list's price rows (lib/archetype-prices.ts
 * packRows, shipped with the page: the same for everyone) and renders only its children; the personal numbers render
 * after hydration once the player has saved cards in this browser.
 *
 *   <OwnedList rows={packRows(typicalCards)}> … <FinishLine currency={cur} /> … <OwnedMark k={c.key} side={false} /> … </OwnedList>
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import BuyOnCardmarket from "@/components/BuyOnCardmarket";
import CopyButton from "@/components/CopyButton";
import { Approx, Arrow } from "@/components/ui/Glyph";
import type { PackedRow } from "@/lib/archetype-prices";
import { unpackRows } from "@/lib/archetype-prices";
import { isBasicName } from "@/lib/cards";
import { wantsListText, type Currency } from "@/lib/currency";
import { tcgplayerMassEntry } from "@/lib/decklist";
import { money } from "@/lib/prices";
import { ownedFor, stillToPay, type LineOwned, type StillToPay } from "@/lib/still-to-pay";
import MyCardsButton from "./MyCardsButton";
import { useOwnedCards } from "./useOwnedCards";

interface Owned {
  result: StillToPay;
  lines: Map<string, LineOwned>; // "main:<key>" / "side:<key>"
  remaining: { name: string; qty: number }[]; // non-basic unowned copies, main + side combined
}

interface OwnedCtx {
  hasList: boolean;
  owned: Owned | null;
}

const Ctx = createContext<OwnedCtx>({ hasList: false, owned: null });

export default function OwnedList({ rows, children }: { rows: PackedRow[]; children: ReactNode }) {
  const mine = useOwnedCards();
  const list = useMemo(() => unpackRows(rows), [rows]);
  const value = useMemo<OwnedCtx>(() => {
    if (!list.length) return { hasList: false, owned: null };
    if (!mine) return { hasList: true, owned: null };
    const result = stillToPay(list, ownedFor(mine, list));
    const lines = new Map<string, LineOwned>();
    const needByName = new Map<string, number>();
    list.forEach((r, i) => {
      const line = result.lines[i];
      lines.set(`${r.side ? "side" : "main"}:${r.key}`, line);
      const need = Math.max(0, r.qty - line.have);
      if (need > 0 && !r.basic && !isBasicName(r.name)) {
        needByName.set(r.name, (needByName.get(r.name) ?? 0) + need);
      }
    });
    const remaining = [...needByName].map(([name, qty]) => ({ name, qty }));
    return { hasList: true, owned: { result, lines, remaining } };
  }, [mine, list]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** "€X more to finish with your cards · you own €Y of it", plus Buy unowned / Copy remaining / My cards actions. */
export function FinishLine({
  currency,
  className = "mt-3 text-[14px]",
  actions = true,
  showButton = true,
}: {
  currency: Currency;
  className?: string;
  actions?: boolean;
  showButton?: boolean;
}) {
  const { hasList, owned: o } = useContext(Ctx);
  if (!hasList) return null;
  if (!o) {
    if (!showButton) return null;
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <MyCardsButton size="xs" />
      </div>
    );
  }
  const { toPay, ownedWorth, unpriced, missing } = o.result;
  const approx = unpriced ? <Approx /> : null;
  const remText = o.remaining.length ? wantsListText(o.remaining) : "";
  return (
    <div>
      <p className={className} data-finish="">
        {missing === 0 ? (
          <b className="font-semibold">You own every card of this list.</b>
        ) : (
          <>
            <b className="num font-semibold">
              {approx}
              {money(toPay, currency)}
            </b>{" "}
            more to finish with your cards
          </>
        )}
        <span className="text-muted">
          {" "}
          ·{" "}
          {ownedWorth > 0 ? (
            <>
              you own <span className="num">{money(ownedWorth, currency)}</span> of it
            </>
          ) : (
            "you own none of it"
          )}
        </span>
      </p>
      {(actions || showButton) && (
        <div className="mt-2 flex flex-wrap items-start gap-2">
          {actions && o.remaining.length > 0 && (
            <>
              {currency === "eur" ? (
                <BuyOnCardmarket text={remText} label="Buy unowned" className="btn min-h-9 gap-0 px-3 text-small font-medium" />
              ) : (
                <a
                  className="btn min-h-9 gap-0 px-3 text-small font-medium"
                  href={tcgplayerMassEntry(o.remaining)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="TCGplayer's mass entry with the unowned cards of this list"
                >
                  Buy unowned
                  <Arrow dir="out" className="ml-1 opacity-70" />
                </a>
              )}
              <CopyButton text={remText} label="Copy remaining" size="xs" />
            </>
          )}
          {showButton && <MyCardsButton size="xs" />}
        </div>
      )}
    </div>
  );
}

/** Before a step line's price: "owned" when every copy is, "own 2 of 4" for some; nothing otherwise. */
export function OwnedMark({ k, side }: { k: string; side: boolean }) {
  const { owned: o } = useContext(Ctx);
  const l = o?.lines.get(`${side ? "side" : "main"}:${k}`);
  if (!l || l.have <= 0) return null;
  return (
    <span className="mr-1.5 font-mono text-[11.5px] font-medium text-ink-2" data-owned="">
      {l.have >= l.qty ? (
        <>
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 16 16"
            className="mr-0.5 inline-block h-3 w-3 shrink-0 align-[-0.12em]"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
          owned
        </>
      ) : (
        `own ${l.have} of ${l.qty}`
      )}
      <span aria-hidden="true"> ·</span>
    </span>
  );
}
