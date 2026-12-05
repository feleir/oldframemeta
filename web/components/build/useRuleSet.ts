"use client";

/**
 * The builder's Old School rule set, chosen once for the whole builder (lib/rulesets.ts): which one is picked (by
 * default the comparison filter's when it is a rule set, else Eternal Central), the printings and policy prices of the
 * list's cards (GET /api/rulesets, asked only for the cards not known yet), the issues under it, the list's price under
 * its policy with the header's CE/IE choice, and the X-points against the budget when X-points is picked.
 *
 *   const ruleset = useRuleSet(format === "oldschool", lines, base.rules, ce ?? false);   // in Builder, once
 *   <Checks ctx={{ …, ruleset }} />   // Counts and legality defers to ruleset.issues; RuleSetCheck shows it
 *
 * Why in Builder and not in RuleSetCheck: the checks render twice (the desktop rail and the phone sheet), and both
 * must show the same choice and the same answer; the generic legality line reads it too.
 */
import { useEffect, useMemo, useState } from "react";
import { isRawKey } from "@/lib/cards";
import type { Line } from "@/lib/builder";
import { deckIssues, policyTotal, rulesetForFilter, rulesetOf, type PolicyPrices, type Ruleset, type RulesetKey, type RulesIssue } from "@/lib/rulesets";
import { listPoints } from "@/lib/xpoints";

interface Known extends PolicyPrices {
  sets: string[];
}

const DEFAULT: RulesetKey = "ec";

export interface RuleSetState {
  rs: Ruleset;
  pick: (key: RulesetKey) => void;
  issues: RulesIssue[];
  loading: boolean; // printings still being read
  failed: boolean;
  ce: boolean;
  price: { total: number; missing: number }; // under rs's policy, the header's CE/IE choice
  xp: ReturnType<typeof listPoints> | null; // X-points only
}

/** `enabled`: Old School (null otherwise: no fetch). `rules`: the comparison filter's rule set; `ce`: the header's CE/IE. */
export function useRuleSet(enabled: boolean, lines: Line[], rules: string | undefined, ce: boolean): RuleSetState | null {
  const [picked, setPicked] = useState<RulesetKey | null>(null);
  const rs = rulesetOf(picked) ?? rulesetForFilter(rules) ?? rulesetOf(DEFAULT)!;
  const [known, setKnown] = useState<Map<string, Known>>(() => new Map());
  const [points, setPoints] = useState<Map<string, number> | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useMemo(() => lines.filter((l) => l.qty > 0), [lines]);
  // The cards whose printings are not known yet (oracle ids; a name no card matched has none).
  const missing = useMemo(() => [...new Set(live.map((l) => l.key))].filter((k) => !isRawKey(k) && !known.has(k)).sort(), [live, known]);
  const ask = enabled ? missing.join(",") : "";

  useEffect(() => {
    if (!enabled || (!ask && points)) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      const p = new URLSearchParams([["format", "oldschool"], ...ask.split(",").filter(Boolean).map((id) => ["id", id])]);
      fetch(`/api/rulesets?${p}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { cards: (Known & { oracle_id: string })[]; points: Record<string, number> }) => {
          setKnown((m) => {
            const next = new Map(m);
            for (const c of j.cards) next.set(c.oracle_id, c);
            // An id the data does not know: remember it as without printings, so it is not asked again.
            for (const id of ask.split(",").filter(Boolean)) if (!next.has(id)) next.set(id, { sets: [], originals: null, reprints: null, reprints_ce: null });
            return next;
          });
          setPoints(new Map(Object.entries(j.points)));
          setFailed(false);
        })
        .catch((e) => {
          if (e?.name !== "AbortError") setFailed(true);
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [enabled, ask, points]);

  const issues = useMemo(
    () => deckIssues(rs, live.map((l) => ({ name: l.name, qty: l.qty, board: l.board, sets: known.get(l.key)?.sets ?? null })), points),
    [rs, live, known, points],
  );
  const price = useMemo(() => policyTotal(live.map((l) => ({ qty: l.qty, prices: known.get(l.key) })), rs.pricePolicy, ce), [live, known, rs, ce]);
  const xp = useMemo(
    () => (rs.pointBudget !== null && points ? listPoints(live.map((l) => ({ card: l.name, copies: l.qty })), points) : null),
    [rs, live, points],
  );
  if (!enabled) return null;
  return { rs, pick: setPicked, issues, loading: missing.length > 0 && !failed, failed, ce, price, xp };
}
