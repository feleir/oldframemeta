/**
 * "Build it in steps" on the archetype page: the typical list cut into what to buy first and what can
 * wait (lib/build-order.ts), each step with its cost and the running total, then a link to the list
 * and, with `editHref`, to the deck builder (app/build) on a copy of the list. Server component. Inside components/collection/OwnedList.tsx
 * (the archetype page wraps it) it also says what the list still costs with the player's cards and marks those owned.
 *
 *   <BuildSteps steps={buildOrder(cards, share, sideShare)} deckHref="/decks/123" listName="Stradon, EC 2026" … />
 */
import Link from "next/link";
import CardLink from "@/components/CardLink";
import { Approx, Arrow } from "@/components/ui/Glyph";
import Section from "@/components/ui/Section";
import { FinishLine, OwnedMark } from "@/components/collection/OwnedList";
import type { BuildStep, StepKind } from "@/lib/build-order";
import { UPGRADE_SHARE_OF_PRICE } from "@/lib/build-order";
import { isRawKey } from "@/lib/cards";
import type { Currency } from "@/lib/currency";
import { pct } from "@/lib/format";
import type { GameFormat } from "@/lib/formats";
import { money } from "@/lib/prices";
import { CORE_SHARE, USUAL_SHARE } from "@/lib/thresholds";

const STEP: Record<StepKind, { title: string; note: string }> = {
  core: {
    title: "Start with the core",
    note: `in ${pct(CORE_SHARE, 0)}+ of the lists: the deck needs them`,
  },
  usual: {
    title: "Then the usual picks",
    note: `in ${pct(USUAL_SHARE, 0)}+ of the lists`,
  },
  choices: {
    title: "This list's own choices",
    note: "other lists play other cards in these slots",
  },
  side: { title: "Sideboard", note: "for the matches after game one" },
  upgrades: {
    title: "Upgrades, last",
    note: `each ${pct(UPGRADE_SHARE_OF_PRICE, 0)}+ of the price; some lists do without`,
  },
};

export default function BuildSteps({
  steps,
  deckHref,
  listName,
  editHref,
  currency,
  format,
  bare = false,
}: {
  steps: BuildStep[];
  deckHref: string;
  listName: string;
  editHref?: string;
  currency: Currency;
  format: GameFormat;
  bare?: boolean;
}) {
  if (!steps.length) return null;
  const m = (x: number) => money(x, currency);
  const body = (
    <>
      <p className="mt-1 max-w-[75ch] text-[14px] text-ink-2">
        The typical list,{" "}
        <Link prefetch={false} href={deckHref} className="link">
          {listName}
        </Link>
        , in the order to buy it: the cards every list plays first, the dearest cards some lists do without last. Basic lands left out.
      </p>
      <FinishLine currency={currency} />
      <ol className="mt-4 grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.kind} className="min-w-0">
            <h3 className="flex items-baseline justify-between gap-3 border-b border-rule pb-1">
              <span className="font-serif text-[17px] font-semibold">
                <span className="num text-muted">{i + 1}.</span> {STEP[s.kind].title}
              </span>
              <span className="num shrink-0 text-[13.5px]">
                {s.unpriced ? <Approx /> : null}
                {m(s.cost)}
              </span>
            </h3>
            <p className="meta mt-0.5 text-[12px]">{STEP[s.kind].note}</p>
            <ul className="mt-1">
              {s.cards.map((c) => (
                <li key={`${c.board}:${c.key}`} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-2 py-0.5 text-[14px]">
                  <span className="num text-right text-ink-2">{c.qty}</span>
                  {isRawKey(c.key) ? (
                    // A name the data never matched to a card has no card page.
                    <span className="min-w-0 truncate">{c.name}</span>
                  ) : (
                    <CardLink name={c.name} format={format} className="min-w-0 truncate" />
                  )}
                  <span className="num text-[13px] text-muted">
                    <OwnedMark k={c.key} side={c.board === "side"} />
                    {c.price === null ? "–" : m(c.qty * c.price)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="num mt-1 text-right text-[12.5px] text-muted">
              total so far {s.unpriced ? <Approx /> : null}
              {m(s.total)}
            </p>
          </li>
        ))}
      </ol>
      {editHref && (
        <p className="mt-4 text-[14px]">
          <Link prefetch={false} href={editHref} className="link">
            Open in builder <Arrow />
          </Link>
        </p>
      )}
    </>
  );
  if (bare) return <div className="pb-4 pt-1">{body}</div>;
  return (
    <Section id="build-h" title="Build it in steps" className="min-w-0">
      {body}
    </Section>
  );
}
