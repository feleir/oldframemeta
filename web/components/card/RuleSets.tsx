// "Rule sets" on an Old School card's page: per variant (lib/rulesets.ts: Swedish, Atlantic, Eternal Central, Pacific,
// Boreal, X-points) the copies a deck may play (4 / 1 / banned / no limit / not in the pool), the X-points cost, and
// one copy's price under the variant's price policy (Swedish: 93/94 printings only; the rest: the cheapest printing
// incl. or excl. CE/IE, the header's choice). Rendered by app/cards/[slug]/page.tsx from CardData.rules; nothing in
// Premodern. The headline above it (CardHero) sums these rows up with lib/rulesets.ts cardHeadline.
//
//   <RuleSets data={data} />
//
// Why: Old School has no single rulebook, and a card's legality and price depend on which one an event follows.
import Link from "next/link";
import Section from "@/components/ui/Section";
import type { CardData } from "@/app/cards/[slug]/_lib/load";
import { productUrl } from "@/lib/currency";
import { money } from "@/lib/prices";
import { inFormat } from "@/lib/routes";
import { cardRulings, playable, policyPrice, priceLabel, statusLabel } from "@/lib/rulesets";

export default function RuleSets({ data }: { data: CardData }) {
  if (!data.rules) return null;
  const { card, points } = data.rules;
  const rulings = cardRulings(data.card.name, card?.sets ?? null, points);
  const originals = policyPrice(card ?? undefined, "originals", data.ce);
  const reprints = policyPrice(card ?? undefined, "reprints", data.ce);
  // The price column whenever a price is known, also when both policies agree (Mishra's Workshop: Antiquities only) or the
  // card is banned everywhere (an ante card): leaving it out read as "no price", while the hero shows one.
  const showPrice = originals !== null || reprints !== null;
  return (
    <Section id="rules-h" title="Rule sets" size="sm" className="min-w-0 scroll-mt-20">
      <p className="mt-1 mb-3 text-[14px] text-muted">
        Copies a deck may play (main deck and sideboard together) under each Old School variant
        {showPrice ? ", and one copy's price under its usual printing policy (Cardmarket, EUR)" : ""}.
      </p>
      <table className="data-table w-full text-[14px]">
        <caption className="sr-only">{data.card.name} under the Old School rule sets</caption>
        <thead>
          <tr>
            <th scope="col" className="pr-2">
              Rule set
            </th>
            <th scope="col" className="px-2">
              Copies
            </th>
            {showPrice && (
              <th scope="col" className="pl-2 text-right">
                Price
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rulings.map((r) => {
            const ok = playable(r.status);
            const policy = r.ruleset.pricePolicy;
            const p = policy === "originals" ? originals : reprints;
            return (
              <tr key={r.ruleset.key}>
                <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                  <span className="font-semibold text-ink">{r.ruleset.label}</span>{" "}
                  <span className="font-mono text-[12px] whitespace-nowrap text-muted">{r.ruleset.short}</span>
                </th>
                <td className={`num px-2 py-1.5 ${ok ? "" : "text-[var(--ban)]"}`}>
                  {statusLabel(r.status)}
                  {r.points ? <span className="text-ink-2"> · {r.points} {r.points === 1 ? "point" : "points"}</span> : null}
                </td>
                {showPrice && (
                  // A card the rule set does not allow keeps its price, muted: what a copy costs, not a deck price.
                  <td className={`num py-1.5 pl-2 text-right ${ok ? "" : "text-muted"}`}>
                    {p === null ? (
                      <span className="text-muted">–</span>
                    ) : policy === "originals" && card?.originals_product ? (
                      <a className="hover:underline" href={productUrl("eur", card.originals_product, data.card.name)} target="_blank" rel="noopener noreferrer">
                        {money(p, "eur")}
                        <span className="sr-only"> ({card.originals_set}, opens Cardmarket)</span>
                      </a>
                    ) : (
                      money(p, "eur")
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[13px] text-muted">
        {showPrice && (
          <>
            Swedish: the cheapest of the 93/94 printings{card?.originals_set ? ` (here ${card.originals_set})` : ""}, Summer Magic allowed; the others: the{" "}
            {priceLabel("reprints", data.ce)}, original frame, reprints too. Events differ on reprints and CE/IE.{" "}
          </>
        )}
        Check with your tournament organiser.{" "}
        <Link prefetch={false} className="link" href={inFormat("/guide#rule-sets", "oldschool")}>
          How the rule sets compare
        </Link>
      </p>
    </Section>
  );
}
