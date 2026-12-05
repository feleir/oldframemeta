// The archetype page's Results section: every deck of the archetype with filters (month, week,
// or in Old School a quarter or year as `period=2026-Q3` / `period=2026`; card played or not,
// placing, list price) and sorting. Decks with a card list open on /decks/[id] (others on their
// source site), and events open on /events/[id]. Evolution cells and "lists without" links land here (#results).
// Cards (lib/card-filter.ts, components/CardsFilter.tsx): `card=` / `not=` take a card key (oracle id,
// or raw:Name for names Scryfall didn't match) or a plain card name, with `match=` and `board=`;
// `page=N` shows the first N × PAGE decks ("Show more" keeps the earlier rows).
// On phones the filters fold behind a "Filter results" button (open when a filter is active).
// Each deck with a card list has a checkbox: ticking 2–4 and "Compare" opens them side by side (/compare).
import type { ReactNode } from "react";
import AutoSubmitForm from "@/components/ui/AutoSubmitForm";
import { Approx } from "@/components/ui/Glyph";
import PhoneFold from "@/components/ui/PhoneFold";
import Section from "@/components/ui/Section";
import Segmented from "@/components/ui/Segmented";
import Form from "next/form";
import Link from "next/link";
import CardsFilter, { NoCardMatches } from "@/components/CardsFilter";
import { CompareCheck } from "@/components/CompareCheck";
import CompareForm from "@/components/CompareForm";
import { compareHidden } from "@/lib/compare";
import { withCardFilterPage } from "@/lib/card-filter-server";
import DeckLink, { ROW_ABOVE } from "@/components/DeckLink";
import type { ArchetypeData } from "@/app/archetypes/[slug]/_lib/load";
import { dateLabel } from "@/lib/dates";
import { describeFilters, filtersQuery, monthLabel, type SearchParams } from "@/lib/filters";
import { CURRENCIES, marketplace } from "@/lib/currency";
import { parsePeriod, periodLabel, periodOf, weekStart } from "@/lib/periods";
import { printingNote } from "@/lib/formats";
import { money } from "@/lib/prices";
import { isLeague, placeShort } from "@/lib/finishes";
import { archetypePath, eventPath, one, withQuery } from "@/lib/routes";

const PAGE = 10;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// Evolution-table state carried along so filtering results doesn't reset the table.
const KEEP = ["evo", "gran", "view", "core"];

export default function Results({ data, sp, lead }: { data: ArchetypeData; sp: SearchParams; lead?: ReactNode }) {
  const { arch, f } = data;
  const monthP = one(sp.month);
  const month = monthP && MONTH.test(monthP) ? monthP : null;
  const weekP = one(sp.week);
  const week = !month && weekP && /^\d{4}-\d{2}-\d{2}$/.test(weekP) ? weekStart(weekP) : null;
  const period = !month && !week ? parsePeriod(one(sp.period)) : null;
  const cf = data.cardFilter;
  const card = cf.matcher.active;
  const place = one(sp.place) ?? "any";
  const maxPriceN = Number(one(sp.maxPrice));
  const maxPrice = Number.isFinite(maxPriceN) && maxPriceN > 0 ? maxPriceN : null;
  const sort = one(sp.sort) ?? "date";
  const pageN = Math.max(1, Number(one(sp.page)) || 1);

  // A month, week, quarter or year (from an evolution cell) replaces the date range.
  const inPeriod = (date: string, m: string) =>
    month ? m === month : week ? weekStart(date) === week : period ? periodOf(date, period.gran) === period.key : true;
  const decks = month || week || period ? data.decks.filter((d) => inPeriod(d.date, d.month)) : data.rangeDecks;

  const priceOf = (lid: number | null) => (lid ? data.listPrice.get(lid)?.price : undefined);
  const short = CURRENCIES.find((c) => c.key === data.currency)?.short ?? "EUR";
  let shown = decks.filter((d) => {
    if (card && !cf.matcher.test(d.lid)) return false;
    if (place === "win" && d.rank_high !== 1) return false;
    if (place === "top4" && (d.rank_high ?? 99) > 4) return false;
    if (place === "top8" && (d.rank_high ?? 99) > 8) return false;
    if (maxPrice !== null) {
      const p = priceOf(d.lid);
      if (p === undefined || p > maxPrice) return false;
    }
    return true;
  });
  if (sort === "price") shown = [...shown].sort((a, b) => (priceOf(a.lid) ?? Infinity) - (priceOf(b.lid) ?? Infinity));
  if (sort === "players") shown = [...shown].sort((a, b) => (b.players ?? -1) - (a.players ?? -1) || b.date.localeCompare(a.date));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const page = Math.min(pageN, pages);
  const pageRows = shown.slice(0, page * PAGE);

  const stats = data.stats;
  const cardOptions = [...stats.main, ...stats.side]
    .filter((s, i, a) => s.pct >= 0.05 && a.findIndex((x) => x.key === s.key) === i)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ key: s.key, name: s.name }));

  const keep: Record<string, string> = {};
  for (const k of KEEP) if (one(sp[k])) keep[k] = one(sp[k])!;
  const base = archetypePath(arch.slug, filtersQuery(f, keep));
  const cur = {
    month: month ?? undefined,
    week: week ?? undefined,
    period: period?.key,
    place: place !== "any" ? place : undefined,
    maxPrice: maxPrice ? String(maxPrice) : undefined,
    sort: sort !== "date" ? sort : undefined,
  };
  // The page's URL with these results filters, and the cards of `spec` (default: the current ones).
  // The card filter resets `page` (lib/card-filter.ts withCardFilter); the page a link asks for ("Show more") goes back on.
  const url = (extra: Record<string, string | undefined>, spec = cf.spec) => {
    const u = withQuery(base, { ...cur, ...extra, page: undefined });
    const q = u.indexOf("?");
    const qs = withCardFilterPage([...new URLSearchParams(q < 0 ? "" : u.slice(q + 1))], spec, extra.page);
    return `${q < 0 ? u : u.slice(0, q)}${qs ? `?${qs}` : ""}`;
  };
  const href = (extra: Record<string, string | undefined>) => `${url(extra)}#results`;
  const filtered = !!(month || week || period || card || place !== "any" || maxPrice);
  const what = [
    month ? monthLabel(month) : week ? `week of ${dateLabel(week)}` : period ? periodLabel(period.key, period.gran) : describeFilters(f),
    card ? cf.text : null,
    place === "win" ? "first places" : place === "top4" ? "top 4" : place === "top8" ? "top 8" : null,
    maxPrice ? `list up to ${money(maxPrice, data.currency)}` : null,
  ].filter(Boolean);
  const sorts = (
    [
      ["date", "Newest"],
      ["players", "Biggest events"],
      ["price", "Cheapest"],
    ] as const
  );
  const lists = data.hasLists; // card filters need card lists
  // Formats whose evolution counts quarters and years (Old School) pick one of those; the others a month or week.
  const byPeriod = data.profile.grans[0] === "quarter";
  const field = "flex min-w-0 flex-col gap-1";

  return (
    <Section
      id="results-h"
      sectionId="results"
      title={
        <>
          Results <span className="num text-[0.75em] text-muted">{shown.length.toLocaleString("en")}</span>
        </>
      }
      aside={<p className="meta">{what.join(" · ")}</p>}
      headClassName="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
      className="min-w-0 scroll-mt-20"
    >
      {lead}
      <div className="mt-3">
        <PhoneFold label="Filter results" open={filtered}>
          {lists && (
            <div className="mb-3 max-md:mt-3">
              <CardsFilter
                action={archetypePath(arch.slug)}
                hash="#results"
                spec={cf.spec}
                cards={cf.cards}
                hidden={Object.fromEntries(new URLSearchParams(url({}, { ...cf.spec, terms: [] }).split("?")[1] ?? ""))}
                names={cardOptions.map((c) => c.name)}
                href={(spec) => url({}, spec)}
                example={cardOptions[0]?.name ?? data.profile.exampleCard}
                listId="results-cards"
                note={`Card filters only match decks with a card list (${decks.filter((d) => d.lid !== null).length} of ${decks.length} here).`}
              />
            </div>
          )}
          {/* Selects apply immediately (AutoSubmitForm); max price submits on Enter or Apply so typing doesn't navigate per keystroke. */}
          <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
            <AutoSubmitForm
              key={[month ?? "", period?.key ?? "", place, maxPrice ?? ""].join("|")}
              action={archetypePath(arch.slug)}
              className="grid w-full grid-cols-2 items-end gap-x-2.5 gap-y-3 md:flex md:w-auto md:flex-wrap md:gap-x-3"
            >
              {cf.params.map(([k, v], i) => (
                <input key={`c${k}${i}`} type="hidden" name={k} value={v} />
              ))}
              {[...new URLSearchParams(filtersQuery(f, keep))].map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              {sort !== "date" && <input type="hidden" name="sort" value={sort} />}
              {week && <input type="hidden" name="week" value={week} />}
              {period && !byPeriod && <input type="hidden" name="period" value={period.key} />}
              {maxPrice !== null && <input type="hidden" name="maxPrice" value={String(maxPrice)} />}
              {byPeriod ? (
                // Old School: the quarters and years its evolution table shows (a handful of lists a month).
                <label className={field}>
                  <span className="micro">Period</span>
                  <select name="period" defaultValue={period?.key ?? ""} className="select w-full md:w-auto">
                    <option value="">Selected range</option>
                    <optgroup label="Quarters">
                      {[...data.evoQuarters].reverse().map((q) => (
                        <option key={q} value={q}>
                          {periodLabel(q, "quarter")}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Years">
                      {[...data.evoYears].reverse().map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
              ) : (
                <label className={field}>
                  <span className="micro">Month</span>
                  <select name="month" defaultValue={month ?? ""} className="select w-full md:w-auto">
                    <option value="">Selected range</option>
                    {[...data.evoMonths].reverse().map((m) => (
                      <option key={m} value={m}>
                        {monthLabel(m)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className={field}>
                <span className="micro">Placing</span>
                <select name="place" defaultValue={place} className="select w-full md:w-auto">
                  <option value="any">Any</option>
                  <option value="win">1st</option>
                  <option value="top4">Top 4</option>
                  <option value="top8">Top 8</option>
                </select>
              </label>
              <noscript>
                <button type="submit" className="btn min-h-9 px-3 text-[14px]">
                  Show
                </button>
              </noscript>
            </AutoSubmitForm>
            <Form
              key={maxPrice ?? "any"}
              action={archetypePath(arch.slug)}
              scroll={false}
              className="flex flex-wrap items-end gap-2.5"
            >
              {cf.params.map(([k, v], i) => (
                <input key={`c${k}${i}`} type="hidden" name={k} value={v} />
              ))}
              {[...new URLSearchParams(filtersQuery(f, keep))].map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              {sort !== "date" && <input type="hidden" name="sort" value={sort} />}
              {month && <input type="hidden" name="month" value={month} />}
              {week && <input type="hidden" name="week" value={week} />}
              {period && <input type="hidden" name="period" value={period.key} />}
              {place !== "any" && <input type="hidden" name="place" value={place} />}
              <label className={field}>
                <span className="micro">List up to ({short})</span>
                <input
                  type="number"
                  name="maxPrice"
                  min={0}
                  step={50}
                  defaultValue={maxPrice ?? ""}
                  placeholder="any"
                  className="min-h-9 w-28 rounded-[4px] border border-control bg-surface px-2.5 text-[14px] text-ink"
                />
              </label>
              <button type="submit" className="btn min-h-9 px-3.5 text-[14px]">
                Apply
              </button>
              {filtered && (
                <Link prefetch={false} href={`${base}#results`} className="link inline-flex min-h-9 items-center text-[14px]">
                  Clear
                </Link>
              )}
            </Form>
          </div>
        </PhoneFold>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="micro">
          Sort
        </span>
        <Segmented
          label="Sort results"
          size="sm"
          options={sorts.map(([k, label]) => ({
            label,
            href: href({
              sort: k === "date" ? undefined : k,
              page: undefined,
            }),
            active: sort === k,
          }))}
        />
      </div>
      {shown.length === 0 ? (
        card ? (
          <div className="py-3">
            <NoCardMatches spec={cf.spec} cards={cf.cards} href={(spec) => `${url({}, spec)}#results`} what="No list here" />
          </div>
        ) : (
          <p className="py-4 text-[14px] text-muted">No decks match.</p>
        )
      ) : (
        <ul className="mt-2 border-t border-line">
          {pageRows.map((d) => {
            const p = d.lid ? data.listPrice.get(d.lid) : undefined;
            return (
              <li key={d.id} className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b border-line py-2.5 md:gap-x-4">
                <span className="row-span-2 -my-1.5 self-start">
                  {d.lid !== null && <CompareCheck form="cmp" id={d.id} label={`${d.player || "Unknown player"}'s list, ${d.event ?? ""} ${dateLabel(d.date)}`} />}
                </span>
                <span className="min-w-0">
                  <span className="font-mono text-[12.5px] font-medium tracking-[0.04em] text-ink-2 uppercase">{placeShort(d.rank_text, d.event)}</span>
                  {d.players && !isLeague(d.event) ? <span className="font-mono text-[12.5px] font-medium tracking-[0.04em] text-muted uppercase"> of {d.players}</span> : null}
                  {" · "}
                  <DeckLink id={d.lid !== null ? d.id : undefined} format={data.format} url={d.url} source={d.source} className="link font-semibold" stretch>
                    {d.player || "Unknown player"}
                  </DeckLink>
                </span>
                <span className="num text-right font-semibold">
                  {p ? (
                    <>
                      {p.missing ? <Approx label="about " /> : null}
                      {money(p.price, data.currency)}
                    </>
                  ) : (
                    <span className="font-normal text-muted" title="No card list">
                      –
                    </span>
                  )}
                </span>
                <span className="col-span-2 truncate text-[13.5px] text-muted" title={d.event ?? ""}>
                  {d.event ? (
                    <Link prefetch={false} href={eventPath(d.event_id, data.format)} className={`${ROW_ABOVE} hover:underline`}>
                      {d.event}
                    </Link>
                  ) : null}{" "}
                  · {dateLabel(d.date)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {lists && pageRows.some((d) => d.lid !== null) && <CompareForm id="cmp" hidden={compareHidden(filtersQuery(f))} />}
      {pages > 1 && (
        <nav aria-label="More results" className="mt-3 flex flex-wrap items-center gap-3">
          <span className="meta">
            Showing {pageRows.length} of {shown.length}
          </span>
          {page < pages && (
            <Link prefetch={false} scroll={false} className="btn btn-sm" href={href({ page: String(page + 1) })}>
              Show {Math.min(PAGE, shown.length - pageRows.length)} more
            </Link>
          )}
          {page > 1 && (
            <Link prefetch={false} scroll={false} className="link text-[14px]" href={href({ page: undefined })}>
              Show fewer
            </Link>
          )}
        </nav>
      )}
      <p className="mt-3 text-[13px] text-muted">
        Decks with a card list and events open on this site (decks without a list open on {data.profile.sources.replace(" and ", " or ")}). Price: the list (main + sideboard) at each card&apos;s cheapest{" "}
        {marketplace(data.currency)} {printingNote(data.format, data.ce)}
        {data.priceDate ? ` (${dateLabel(data.priceDate)})` : ""}; <Approx /> when a card has no price; – when the deck has no card list.
      </p>
    </Section>
  );
}
