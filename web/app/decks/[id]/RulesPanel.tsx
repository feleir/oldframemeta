// The deck page's "Rules" check (Old School): the list as reported under each rule set of lib/rulesets.ts, legal or
// the issues ("2 Strip Mine (1 allowed), Hymn to Tourach: Fallen Empires card"), the event's own rule set first and
// marked when known (events.ruleset), and the list's price under the two price policies, named by lib/rulesets.ts
// priceLabel: 93/94 printings (Swedish) and the cheapest printing incl. or excl. CE/IE (the others, the header's choice,
// the same total as the page's List price).
//
//   <RulesPanel cards={…} rules={await rulesetCards(ids)} points={pointsMap} eventRuleset="swedish" ce={ce} />
//
// Why: an Old School list that placed under one rule set may not be legal under another, and Swedish events ask for
// the 93/94 printings, which can cost several times the reprints.
import Link from "next/link";
import Section from "@/components/ui/Section";
import { Approx } from "@/components/ui/Glyph";
import type { RulesetCard } from "@/lib/queries";
import { money } from "@/lib/prices";
import { inFormat } from "@/lib/routes";
import { deckIssues, issuesLine, policyTotal, priceLabel, RULESETS, rulesetForFilter, SOURCES } from "@/lib/rulesets";

export interface RulesPanelCard {
  name: string;
  qty: number;
  board: "main" | "side";
  oracle_id: string | null;
}

export default function RulesPanel({
  cards,
  rules,
  points,
  eventRuleset,
  ce,
}: {
  cards: RulesPanelCard[];
  rules: Map<string, RulesetCard>;
  points: Map<string, number> | null;
  eventRuleset: string | null;
  ce: boolean;
}) {
  const own = rulesetForFilter(eventRuleset);
  const order = own ? [own, ...RULESETS.filter((r) => r.key !== own.key)] : RULESETS;
  const list = cards.map((c) => ({ ...c, sets: c.oracle_id ? (rules.get(c.oracle_id)?.sets ?? null) : null }));
  const priced = cards.map((c) => ({ qty: c.qty, prices: c.oracle_id ? rules.get(c.oracle_id) : undefined }));
  const originals = policyTotal(priced, "originals", ce);
  const reprints = policyTotal(priced, "reprints", ce);
  const price = (t: { total: number; missing: number }) => (
    <b className="num">
      {t.missing ? <Approx label="about " /> : null}
      {money(t.total, "eur")}
    </b>
  );
  const prices = [
    { key: "originals", node: <>{price(originals)} in {priceLabel("originals", ce)}</> },
    { key: "reprints", node: <>{price(reprints)} at the {priceLabel("reprints", ce)} (the other rule sets)</> },
  ];
  if (own?.pricePolicy === "reprints") prices.reverse();
  return (
    <Section id="rules-h" title="Rules" size="md">
      <p className="mt-1 text-[14px] text-muted">
        The list as reported, under each Old School rule set{own ? `; this event played ${own.label} rules` : ""}.
      </p>
      <ul className="mt-2 border-t border-line text-[14px]">
        {order.map((rs) => {
          const issues = deckIssues(rs, list, points);
          const mine = own?.key === rs.key;
          return (
            <li key={rs.key} className={`grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 border-b border-line py-1.5 ${mine ? "bg-sunken" : ""}`}>
              <span className={`pl-1 ${mine ? "font-semibold text-ink" : "text-ink-2"}`}>
                {rs.label}
                {mine && <span className="block font-mono text-[12px] font-medium tracking-[0.04em] text-muted uppercase">This event</span>}
              </span>
              <span className={issues.length ? "text-ink" : "text-muted"}>{issues.length ? issuesLine(issues) : "Legal"}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[14px] text-ink-2">
        List price, Cardmarket: {prices[0].node} · {prices[1].node}.
      </p>
      <p className="mt-1 text-[13px] text-muted">
        Rules as of {SOURCES[0].asOf}; X-points under today&apos;s list. <Approx /> when a card has no price in those printings. Check with your tournament
        organiser.{" "}
        <Link prefetch={false} className="link" href={inFormat("/guide#oldschool", "oldschool")}>
          The rule sets compared
        </Link>
      </p>
    </Section>
  );
}
