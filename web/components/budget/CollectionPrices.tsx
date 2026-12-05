"use client";
/**
 * The Budget page against the player's cards (lib/still-to-pay.ts): per archetype row, what its typical list
 * still costs ("You own cards worth €Y of its typical list · €X more to finish"), and a toggle that orders the
 * rows cheapest to finish first. With a collection in this browser (Your cards' list or the builder's ticks,
 * components/collection/useOwnedCards.ts) it fetches the shown archetypes' price rows from /api/archetype-prices,
 * one request for all of them (lib/collection-prices.ts; cacheable: the URL names the filters, format, currency and
 * CE choice the page shows), kept by that URL so a change of any of them never shows the last numbers; a row with
 * no list in the answer reads "no estimate", and sorts last under "Cheapest to finish";
 * without one it fetches nothing and renders nothing new, and on the server and during hydration it renders the
 * rows as they came, so the page's HTML is the same for everyone.
 *
 *   <CollectionPrices slugs={…} query={filtersQuery(f)} format={fmt} currency={cur} ce={…}>
 *     … <FinishSort /> … <SortedRows items={[{ key: slug, node: <li>…<RowFinish slug={slug} /></li> }]} /> …
 *   </CollectionPrices>
 */
import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Approx } from "@/components/ui/Glyph";
import Segmented from "@/components/ui/Segmented";
import { useOwnedCards } from "@/components/collection/useOwnedCards";
import { unpackLists } from "@/lib/archetype-prices";
import { EMPTY_PRICES, finishOrder, listsFor, mergeAnswer, pricesRequests, retryDelayMs, type PricesRequest, type PricesState } from "@/lib/collection-prices";
import type { Currency } from "@/lib/currency";
import type { GameFormat } from "@/lib/formats";
import { money } from "@/lib/prices";
import { ownedFor, stillToPay, type PriceRow, type StillToPay } from "@/lib/still-to-pay";

type Order = "played" | "finish";

interface State {
  results: Map<string, StillToPay | null>; // null: no estimate (no list in the answer)
  order: Order;
  setOrder: (o: Order) => void;
  currency: Currency;
}

const Ctx = createContext<State | null>(null);

/** Answers already fetched this visit, by URL (the browser's HTTP cache keeps them across visits). */
const fetched = new Map<string, Promise<Map<string, PriceRow[] | null>>>();
const RETRIES = 3;

async function answerOf(req: PricesRequest): Promise<Map<string, PriceRow[] | null>> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(req.url);
    // Past the per-address budget (lib/api-limits.ts): wait as told, a few times, rather than show nothing.
    if (r.status === 429 && attempt < RETRIES) {
      await new Promise((ok) => setTimeout(ok, retryDelayMs(r.headers.get("retry-after"))));
      continue;
    }
    if (!r.ok) throw new Error(String(r.status));
    return unpackLists(await r.json(), req.slugs);
  }
}

function listsOf(req: PricesRequest): Promise<Map<string, PriceRow[] | null>> {
  let p = fetched.get(req.url);
  if (!p) {
    p = answerOf(req).catch(() => {
      fetched.delete(req.url); // try again on the next visit to the page
      return new Map(req.slugs.map((s) => [s, null] as const));
    });
    fetched.set(req.url, p);
  }
  return p;
}

export default function CollectionPrices({
  slugs,
  query,
  format,
  currency,
  ce,
  children,
}: {
  slugs: string[];
  query: string;
  format: GameFormat;
  currency: Currency;
  ce: boolean | null; // the page's CE choice where the format offers one, else null
  children: ReactNode;
}) {
  const mine = useOwnedCards();
  const [state, setState] = useState<PricesState>(EMPTY_PRICES);
  const [order, setOrder] = useState<Order>("played");
  const has = mine !== null;
  const requests = useMemo(() => pricesRequests(slugs, query, format, currency, ce), [slugs, query, format, currency, ce]);
  // Every input in one string: the answers are kept under it, and those for another one are never shown.
  const key = requests.map((r) => r.url).join(" ");

  useEffect(() => {
    if (!has || !key) return;
    let live = true;
    for (const req of requests) {
      void listsOf(req).then((answer) => {
        if (live) setState((s) => mergeAnswer(s, key, answer));
      });
    }
    return () => {
      live = false;
    };
    // `requests` is `key` as objects: the key alone decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [has, key]);

  const lists = listsFor(state, key);
  const results = useMemo(() => {
    const out = new Map<string, StillToPay | null>();
    if (!mine) return out;
    for (const [slug, rows] of lists) out.set(slug, rows ? stillToPay(rows, ownedFor(mine, rows)) : null);
    return out;
  }, [mine, lists]);

  const value = useMemo(() => ({ results, order, setOrder, currency }), [results, order, currency]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** "Most played · Cheapest to finish", once some row has its number; nothing before. */
export function FinishSort({ className = "mt-3" }: { className?: string }) {
  const s = useContext(Ctx);
  if (!s || ![...s.results.values()].some(Boolean)) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${className}`}>
      <span className="text-[14px] text-ink-2">With your cards:</span>
      <Segmented
        as="button"
        size="sm"
        label="Order"
        options={[
          { label: "Most played", active: s.order === "played", onClick: () => s.setOrder("played") },
          { label: "Cheapest to finish", active: s.order === "finish", onClick: () => s.setOrder("finish") },
        ]}
      />
    </div>
  );
}

/** The rows in the page's order, or cheapest to finish first (rows without a number last, in the page's order). */
export function SortedRows({ items, className }: { items: { key: string; node: ReactNode }[]; className?: string }) {
  const s = useContext(Ctx);
  const shown = s && s.order === "finish" ? finishOrder(items, (it) => s.results.get(it.key)?.toPay) : items;
  return <ul className={className}>{shown.map((it) => <Fragment key={it.key}>{it.node}</Fragment>)}</ul>;
}

/**
 * One row's "You own cards worth €Y of its typical list · €X more to finish"; "No estimate" when the answer had no
 * list for it; nothing before the answer.
 */
export function RowFinish({ slug, className = "col-span-2 text-[14px]" }: { slug: string; className?: string }) {
  const s = useContext(Ctx);
  const r = s?.results.get(slug);
  if (!s || r === undefined) return null;
  if (r === null)
    return (
      <span className={`${className} text-muted`} data-finish={slug} data-no-estimate="">
        No estimate of what its typical list still costs you.
      </span>
    );
  const m = (x: number) => money(x, s.currency);
  return (
    <span className={className} data-finish={slug}>
      {r.missing === 0 ? (
        <b className="font-semibold">You own every card of its typical list.</b>
      ) : (
        <>
          {r.ownedWorth > 0 ? (
            <>
              You own cards worth <span className="num">{m(r.ownedWorth)}</span> of its typical list
            </>
          ) : (
            "You own none of its typical list"
          )}{" "}
          (<span className="num">{m(r.total)}</span>) ·{" "}
          <b className="num font-semibold">
            {r.unpriced ? <Approx /> : null}
            {m(r.toPay)}
          </b>{" "}
          more to finish
        </>
      )}
    </span>
  );
}
