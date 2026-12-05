"use client";

/**
 * The builder's next steps for the current list, in one object (the pure computations are lib/builder-advice.ts):
 *
 *   const advice = useAdvice(lines, data, cardMap, dismissed, owned);
 *   advice.flex (flex slots, all; the tab shows five) · advice.plan (sideboard grid) · advice.hate · advice.swaps
 *   · advice.swapSkips (dear lines the swaps leave out: owned, restricted, Power)
 *
 * Each part is memoised on what it reads; without the archetype's numbers every part is empty. Kept apart from
 * useChecks so the checks and the next steps stay separate tabs of the panel (ChecksTabs.tsx). `owned`: the cards
 * ticked "I own this", which the swaps skip and price at nothing to buy.
 */
import { useMemo } from "react";
import { cheaperSwaps, flexSlots, listHate, sideboardPlan, type SwapSkips } from "@/lib/builder-advice";
import type { ArchData, CardData, Line } from "@/lib/builder";

const NO_SKIPS: SwapSkips = { owned: 0, kept: [] };

export function useAdvice(lines: Line[], answer: ArchData | null, cards: Map<string, CardData>, dismissed: Set<string>, owned: Set<string> = new Set()) {
  // An answer kept by the browser from before these parts existed (an hour at most) reads as empty, not as an error.
  const data = useMemo(
    () =>
      answer && {
        ...answer,
        rising: answer.rising ?? null,
        swaps: answer.swaps ?? [],
        field: answer.field ?? { decks: 0, archetypes: [] },
        fieldHate: answer.fieldHate ?? { lists: 0, uses: [] },
      },
    [answer],
  );
  const flex = useMemo(() => (data ? flexSlots(lines, data, cards, dismissed) : []), [lines, data, cards, dismissed]);
  const plan = useMemo(() => (data ? sideboardPlan(lines, data, cards) : []), [lines, data, cards]);
  const hate = useMemo(() => (data ? listHate(lines, cards, data.fieldHate) : null), [lines, data, cards]);
  const swapped = useMemo(() => (data ? cheaperSwaps(lines, cards, data, owned) : null), [lines, data, cards, owned]);
  return { flex, plan, hate, swaps: swapped?.ideas ?? [], swapSkips: swapped?.skipped ?? NO_SKIPS };
}

export type AdviceResult = ReturnType<typeof useAdvice>;
