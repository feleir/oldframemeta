// Panels of the archetype page: What changed (four stories with 12-month sparklines, each tagged with
// its kind and the periods it compares) and Cost to
// build (median, range strip with min/max, cost drivers, the unpriced-card note).
import Link from "next/link";
import type { ReactNode } from "react";
import type { Board } from "@/lib/cards";
import { marketplace, type Currency } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { STORY_TITLE, type Cost, type Story } from "@/lib/evolution";
import { pct } from "@/lib/format";
import { priceBasis, type GameFormat } from "@/lib/formats";
import { money } from "@/lib/prices";
import CardLink from "@/components/CardLink";
import { Arrow, withArrows } from "@/components/ui/Glyph";
import RangeStrip from "@/components/ui/RangeStrip";
import Section from "@/components/ui/Section";
import { StoryLine, Tag } from "./ui";

export function WhatChanged({
  stories,
  board,
  ends,
  bans = [],
  unit = "month",
  empty,
  wide = true,
  format = "premodern",
}: {
  stories: Story[];
  board: Board;
  ends?: (i: number) => string; // label of period i: the first and last period with a value go under each sparkline
  bans?: number[]; // period indexes with a ban-list change
  unit?: string; // the period of the sparklines ("month", "quarter", …)
  empty?: string; // the text when there are no stories (too few lists, or no big moves)
  wide?: boolean; // the full page width: one row of four from 1024 px (else two by two, beside the key cards)
  format?: GameFormat; // card links open in this format
}) {
  if (!stories.length)
    return (
      <p className="text-[14px] text-muted">
        {empty ?? `No big ${board === "side" ? "sideboard " : ""}changes to report: no card moved by 20 points or more, beyond normal variation, across months with at least 20 lists.`}
      </p>
    );
  const at = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v)}%`);
  // The first and last period with a value (an Old School quarter can have no lists).
  const span = (series: (number | null)[]) => {
    const i = series.findIndex((v) => v !== null);
    const j = series.findLastIndex((v) => v !== null);
    return i < 0 ? [0, series.length - 1] : [i, j];
  };
  const note = (s: Story) => {
    const [i, j] = span(s.series);
    return { first: `${ends!(i)} · ${at(s.series[i])}`, last: `${ends!(j)} · ${at(s.series[j])}` };
  };
  return (
    <ul className={`grid grid-cols-2 gap-x-4 sm:gap-x-8 ${wide ? "lg:grid-cols-4 lg:gap-x-0" : ""}`}>
      {stories.map((s) => (
        <li
          key={s.row.key}
          className={`flex min-w-0 flex-col gap-1.5 border-b border-line py-3.5 ${
            wide ? "lg:border-b-0 lg:border-l lg:px-6 lg:pt-1 lg:pb-0 lg:first:border-l-0 lg:first:pl-0 lg:last:pr-0" : ""
          }`}
        >
          <Tag>
            {STORY_TITLE[s.kind]}
            {/* The periods compared: on their own line in the narrow two-up grid of phones. */}
            <span className="max-sm:block">
              <span className="max-sm:hidden"> · </span>
              {/* Keep "Oct ’26" whole when the line wraps: only the spaces around the arrow may break. */}
              {withArrows(s.compared.split(" → ").map((x) => x.replace(/ /g, " ")).join(" → "))}
            </span>
          </Tag>
          <h3 className="text-[18px] leading-[1.2] md:text-[21px]">
            {s.row.oracle_id ? (
              <CardLink name={s.row.name} format={format} tone="inherit" />
            ) : (
              s.row.name
            )}
          </h3>
          <StoryLine values={s.series} mark={s.mark} bans={bans} label={`${s.row.name}: share of lists by ${unit}, 0 to 100%`} />
          {ends && (
            <p className="meta flex justify-between gap-2 text-[12px]" aria-hidden="true">
              <span className="max-sm:hidden">
                {note(s).first}
              </span>
              <span className="ml-auto">
                {note(s).last}
              </span>
            </p>
          )}
          <p className="text-[13.5px] leading-[1.45] text-ink-2 md:text-[14px]">
            {s.text.map((t, i) => (typeof t === "string" ? <span key={i}>{withArrows(t)}</span> : <b key={i} className="text-ink">{t.b}</b>))}
            {board === "side" ? " (sideboard)" : ""}.
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Cost to build: median, the lists on a strip from 0 (80% band, median, full min–max range), cost
 * drivers with bars, then `children` (the typical list). Every amount is in `currency` (the one
 * `cost` was computed in).
 */
export function CostPanel({
  cost,
  currency,
  priceDate,
  withoutHref,
  children,
  format = "premodern",
  ce = false,
  compact = false,
}: {
  cost: Cost;
  currency: Currency;
  priceDate: string | null;
  withoutHref?: string;
  children?: ReactNode;
  format?: GameFormat; // card links open in this format
  ce?: boolean; // Collectors' Edition counted (the header's choice): the label names it in Old School
  compact?: boolean; // omit the large median repeat when the hero ledger already shows it
}) {
  const m = (x: number | null) => money(x, currency);
  const top = cost.drivers[0];
  const basis = priceBasis(format, ce);
  return (
    <Section id="cost-h" title="Cost to build" className="min-w-0 scroll-mt-20">
      <p className="mt-1 text-[14px] text-muted">
        {basis.charAt(0).toUpperCase() + basis.slice(1)}, {marketplace(currency)}
        {priceDate ? `, ${dateLabel(priceDate)}` : ""}
        {cost.lists ? (
          <>
            ; <span className="num">{cost.lists}</span> priced lists
          </>
        ) : null}
        .
      </p>
      {cost.lists === 0 ? (
        <p className="mt-3 text-[14px] text-muted">No priced card lists in this range.</p>
      ) : (
        <>
          {!compact && (
            <p className="mt-4 flex items-baseline gap-2">
              <span className="num font-serif text-[44px] leading-none font-semibold tracking-[-0.02em] md:text-[54px]">{m(cost.median)}</span>
              <span className="text-muted">median list</span>
            </p>
          )}
          <RangeStrip
            className={compact ? "mt-4" : "mt-5"}
            scale={cost.max ?? 0}
            lo={cost.p10}
            hi={cost.p90}
            median={cost.median}
            min={cost.min}
            max={cost.max}
            label={`80% of lists cost ${m(cost.p10)} to ${m(cost.p90)}; median ${m(cost.median)}; cheapest ${m(cost.min)}, most expensive ${m(cost.max)}`}
          />
          <p className="meta mt-1.5 flex justify-between gap-2 text-[12px]" aria-hidden="true">
            <span>{currency === "usd" ? "$0" : "€0"}</span>
            <span className="text-center">
              {compact ? `median ${m(cost.median)} · ` : ""}80% of lists: {m(cost.p10)}–{m(cost.p90)}
            </span>
            <span>{m(cost.max)}</span>
          </p>
          <p className="mt-2 text-[13.5px] text-muted">
            Range <span className="num">{m(cost.min)}–{m(cost.max)}</span>, cheapest list to most expensive
            {cost.incomplete ? (
              <>
                ; <span className="num">{cost.incomplete}</span> {cost.incomplete === 1 ? "list has" : "lists have"} a card without a price
              </>
            ) : null}
            .
          </p>
          <h3 className="micro mt-6">Where the money goes</h3>
          <p className="mt-1 text-[13px] text-muted">
            Share of what a list near the median costs: the {cost.nearMedian} {cost.nearMedian === 1 ? "list" : "lists"} priced within 25% of the median.
          </p>
          <ul className="mt-1">
            {cost.drivers.map((d) => (
              <li key={d.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 border-b border-line py-2.5">
                <span className="min-w-0 truncate">
                  {d.oracle_id ? (
                    <CardLink name={d.name} format={format} tone="inherit" />
                  ) : (
                    d.name
                  )}{" "}
                  <span className="num text-[13.5px] text-muted">{m(d.price)} each · in {d.lists} of {cost.nearMedian}</span>
                </span>
                <b className="num font-semibold">{pct(d.share, 0)}</b>
                <span className="col-span-2 block h-1.5 bg-sunken" aria-hidden="true">
                  <span className="block h-full bg-ink-2" style={{ width: `${(100 * d.share).toFixed(1)}%` }} />
                </span>
              </li>
            ))}
          </ul>
          {top && withoutHref && top.share >= 0.25 && (
            <p className="mt-3 text-[14px]">
              {top.name} is {pct(top.share, 0)} of what a list near the median costs.{" "}
              <Link prefetch={false} href={withoutHref} className="link">
                Lists without it <Arrow />
              </Link>
            </p>
          )}
        </>
      )}
      {children}
    </Section>
  );
}
