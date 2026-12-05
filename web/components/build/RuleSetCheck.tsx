"use client";

/**
 * The builder's Old School rule-set check: a picker for the rule set, what keeps the list from being legal under it,
 * the list's price under its price policy (Swedish: 93/94 printings; the others: the cheapest printing incl. or excl.
 * CE/IE, the header's choice; lib/rulesets.ts rulesetPriceLabel) and, for X-points only, the points against the budget.
 * The state is Builder's (useRuleSet.ts), so the desktop rail and the phone sheet show the same choice:
 *
 *   {ruleset && <RuleSetCheck ruleset={ruleset} headingId={id} />}
 *
 * Ids come from useId (the checks render twice). Why a component of its own: the rule sets are Old School's alone,
 * and the rest of the checks stay format-agnostic.
 */
import { useId } from "react";
import { money } from "@/lib/prices";
import { Approx } from "@/components/ui/Glyph";
import { inFormat } from "@/lib/routes";
import { RULESETS, rulesetPriceLabel, type RulesetKey } from "@/lib/rulesets";
import type { RuleSetState } from "./useRuleSet";

export default function RuleSetCheck({ ruleset, headingId }: { ruleset: RuleSetState; headingId: string }) {
  const pickId = useId();
  const { rs, issues, loading, failed, price, xp, ce } = ruleset;

  return (
    <section className="panel-thin pt-2 pb-4" aria-labelledby={headingId}>
      <h3 id={headingId} className="micro mb-1.5 scroll-mt-20">
        Rule set
      </h3>
      <label className="sr-only" htmlFor={pickId}>
        Old School rule set
      </label>
      <select id={pickId} className="select min-h-11 max-w-full" value={rs.key} onChange={(e) => ruleset.pick(e.target.value as RulesetKey)}>
        {RULESETS.map((r) => (
          <option key={r.key} value={r.key}>
            {r.label}
          </option>
        ))}
      </select>
      <div aria-live="polite">
        {failed && <p className="mt-1.5 text-muted">The printings could not be read just now; the check below may miss cards.</p>}
        {issues.length === 0 ? (
          <p className="mt-1.5 text-muted">{loading ? "Checking the printings…" : `Legal under ${rs.label} rules as listed.`}</p>
        ) : (
          <ul className="mt-1.5 space-y-0.5">
            {issues.map((i) => (
              <li key={`${i.kind}:${i.card ?? ""}`} className="text-[var(--down)]">
                {i.text}
              </li>
            ))}
          </ul>
        )}
      </div>
      {xp && (
        <p className="num mt-1.5">
          X-points <b>{xp.points}</b> <span className="text-muted">of {rs.pointBudget}</span>
          {xp.cards.length > 0 && <span className="block text-[13px] text-muted">{xp.cards.map((c) => `${c.card} ${c.points}`).join(" · ")}</span>}
        </p>
      )}
      <p className="num mt-1.5">
        <b>
          {price.missing ? <Approx /> : null}
          {money(price.total, "eur")}
        </b>{" "}
        <span className="text-muted">
          {rs.pricePolicy === "originals" ? "in" : "at the"} {rulesetPriceLabel(rs, ce)}
        </span>
      </p>
      <p className="mt-1 text-[12.5px] text-muted">
        {rs.pricePolicy === "originals" ? "Swedish events usually ask for 93/94 printings (Summer Magic too). " : "Events differ on CE/IE; the header's select sets it. "}
        Cardmarket, EUR. Check with your tournament organiser.{" "}
        <a className="link" href={inFormat("/guide#rule-sets", "oldschool")}>
          The rule sets compared
        </a>
      </p>
    </section>
  );
}
