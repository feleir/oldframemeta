"use client";

/**
 * Every check of the builder for the current list, in one object (the pure computations are lib/builder.ts):
 *
 *   const checks = useChecks(lines, data, cardMap, owned, formatName, ruleset, elsewhere);
 *   checks.counts.main · checks.staples (null without the archetype's numbers) · checks.problems · checks.notes
 *
 * Each part is memoised on what it reads, so an "I own this" tick only recomputes the price and the owned tally.
 * Builder passes the object to <Checks> and reads its counts, price, problems and notes for the phone bar
 * (lib/builder.ts barSummary). Problems: what keeps the list from being legal; notes: advice only. `ruleset` (Old
 * School, useRuleSet.ts): legality is the picked rule set's, so the generic check keeps only the unknown names and the
 * problems count the rule set's issues. `elsewhere`: names the other format knows (lib/builder.ts legality: "not legal
 * in"). Why: Checks took each result as its own prop (22 of them with the context).
 */
import { useMemo } from "react";
import { adviceCount, counts, legality, manaCheck, ownedTally, priceCheck, problemCount, staples, type ArchData, type CardData, type Line } from "@/lib/builder";
import type { RuleSetState } from "./useRuleSet";

export function useChecks(
  lines: Line[],
  data: ArchData | null,
  cards: Map<string, CardData>,
  owned: Set<string>,
  formatName: string,
  ruleset: RuleSetState | null,
  elsewhere: ReadonlyMap<string, string> = new Map(),
) {
  const st = useMemo(() => (data ? staples(lines, data, cards) : null), [lines, data, cards]);
  const mana = useMemo(() => manaCheck(lines, cards), [lines, cards]);
  const price = useMemo(() => priceCheck(lines, cards, owned), [lines, cards, owned]);
  const byRuleSet = ruleset !== null;
  const issues = useMemo(() => legality(lines, cards, formatName, byRuleSet, elsewhere), [lines, cards, formatName, byRuleSet, elsewhere]);
  const cnt = useMemo(() => counts(lines), [lines]);
  const tally = useMemo(() => ownedTally(lines, owned), [lines, owned]);
  return { staples: st, mana, price, issues, counts: cnt, owned: tally, problems: problemCount(cnt, issues, ruleset?.issues), notes: adviceCount(st) };
}

export type ChecksResult = ReturnType<typeof useChecks>;
