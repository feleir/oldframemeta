import type { Metadata } from "next";
import { Arrow } from "@/components/ui/Glyph";
import Link from "next/link";
import FilterBar from "@/components/FilterBar";
import PrefsScope from "@/components/PrefsScope";
import SmallMultiples, { headlineIndex } from "@/components/charts/SmallMultiples";
import AutoSubmitForm from "@/components/ui/AutoSubmitForm";
import ChangeChip from "@/components/ui/ChangeChip";
import Segmented from "@/components/ui/Segmented";
import RowList from "@/components/ui/RowList";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import TableScroll from "@/components/ui/TableScroll";
import { aidKey, buildMeta } from "@/lib/aggregate";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { addMonths, filtersQuery, monthLabel, monthsBetween, parseRange, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import { shareChanges, type Change } from "@/lib/meta-overview";
import { parseGran, periodLabel, periodPosition, periodsBetween, plotWindow } from "@/lib/periods";
import { archetypes, bans, fieldCounts, type Archetype } from "@/lib/queries";
import { formatLabel, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypePath, one, withQuery } from "@/lib/routes";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} meta over time`,
    description: `How the ${game} Magic: The Gathering meta moved: the top archetypes month by month or week by week, and two periods compared.`,
  };
}

const PANELS = 12;
const MIN_DECKS = 40;
// A month or week with fewer decks than this share of the median one is shaded ("read with care").
const WEAK_SHARE = 0.4;

export default async function TrendsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f: base, first, last, partial: partialMonth, allMonths, format: fmt } = await pageFilters(sp);
  // Without `from`, trends plot at least PLOT_MONTHS months (the bar's "All" preset gives the whole history).
  const f = one(sp.from) ? base : { ...base, from: plotWindow(base.from, base.to, first)[0] };
  const allowWeek = profile(fmt).grans.includes("week");
  const gran = parseGran(sp, allowWeek ? ["month", "week"] : ["month"]);
  const months = periodsBetween(f.from, f.to, gran);
  const archs = await archetypes();
  const banList = await bans();
  const scale = one(sp.scale) === "own" ? "own" : "same";

  const meta = buildMeta(await fieldCounts(f, f.from, f.to, gran), months, archs, []);
  const filled = meta.monthTotals.filter((t) => t > 0).sort((a, b) => a - b);
  const median = filled.length ? filled[Math.floor(filled.length / 2)] : 0;
  const weak = meta.monthTotals.map((t) => t > 0 && t < WEAK_SHARE * median);
  // The month the data was loaded in is still filling in: shaded, "so far", and not the headline figure.
  const partial = months.map((m) => gran === "month" && m === partialMonth);
  const unit = gran === "week" ? "week" : "month";
  const rows = meta.rows.filter((r) => r.arch.id !== null);
  const query = filtersQuery(f);
  const keep: Record<string, string> = {};
  if (scale === "own") keep.scale = "own";
  if (allowWeek && gran === "week") keep.gran = "week";
  for (const k of ["a", "b"]) if (one(sp[k])) keep[k] = one(sp[k])!;
  const self = (extra: Record<string, string | null>) => withQuery(`/trends?${filtersQuery(f, keep)}`, extra);

  const withData = (vals: number[]) => vals.map((v, i) => (meta.monthTotals[i] ? v : null));
  // The range's top archetypes, ordered by the figure each panel prints: its share in the last full period.
  const head = headlineIndex(meta.monthTotals, weak, partial);
  const panels = rows
    .slice(0, PANELS)
    .map((r) => ({ name: r.arch.name, href: archetypePath(r.arch.slug, query), values: withData(r.monthly) }))
    .sort((a, b) => (b.values[head] ?? -1) - (a.values[head] ?? -1));
  const headLabel = head >= 0 ? periodLabel(months[head], gran) : null;
  const bansIn = banList.filter((b) => periodPosition(months, b.date, gran) !== null);

  // Compare two ranges.
  const lastBan = [...banList].reverse().find((b) => b.date.slice(0, 7) > first && b.date.slice(0, 7) <= last);
  const presets: { label: string; a: [string, string]; b: [string, string] }[] = [];
  const clip = (m: string) => (m < first ? first : m);
  if (addMonths(last, -3) >= first)
    presets.push({ label: "Last 3 vs previous 3 months", a: [clip(addMonths(last, -5)), addMonths(last, -3)], b: [addMonths(last, -2), last] });
  if (addMonths(last, -1) >= first) presets.push({ label: "Last month vs the one before", a: [addMonths(last, -1), addMonths(last, -1)], b: [last, last] });
  if (lastBan) {
    const m = lastBan.date.slice(0, 7);
    presets.push({ label: `Before vs after the ${lastBan.card} ban`, a: [first, addMonths(m, -1)], b: [addMonths(m, 1) > last ? m : addMonths(m, 1), last] });
  }
  const pa = parseRange(sp.a, first, last);
  const pb = parseRange(sp.b, first, last);
  const cmpA = pa ?? presets[0]?.a ?? [first, first];
  const cmpB = pb ?? presets[0]?.b ?? [last, last];
  const changes = shareChanges(await fieldCounts(f, cmpA[0], cmpA[1]), await fieldCounts(f, cmpB[0], cmpB[1]));
  const byArch = archs
    .filter((a) => a.id !== null)
    .map((a) => ({ a, c: changes.get(aidKey(a.id)) }))
    .filter((x): x is { a: (typeof archs)[number]; c: NonNullable<typeof x.c> } => !!x.c);
  const totalA = byArch[0]?.c.totalA ?? 0;
  const totalB = byArch[0]?.c.totalB ?? 0;
  const big = byArch.filter((x) => x.c.nA + x.c.nB >= MIN_DECKS).sort((x, y) => y.c.b - y.c.a - (x.c.b - x.c.a));
  const appeared = byArch.filter((x) => x.c.nA === 0 && x.c.nB > 0).sort((x, y) => y.c.nB - x.c.nB);
  const vanished = byArch.filter((x) => x.c.nB === 0 && x.c.nA > 0).sort((x, y) => y.c.nA - x.c.nA);
  const aLabel = monthRangeLabel(cmpA[0], cmpA[1]);
  const bLabel = monthRangeLabel(cmpB[0], cmpB[1]);
  const rangeSel = "select max-w-full";

  return (
    <div className="space-y-10">
      <FilterBar path="/trends" filters={f} months={allMonths} keep={keep} />
      <div>
        <PageHeader kicker={<>Over time · {formatLabel(f.format ?? "premodern")}</>} title="Over time">
          {gran === "week" ? "Weekly" : "Monthly"} share of reported decks. {monthLabel(f.from)} – {monthLabel(f.to)}.{" "}
          {lastBan && (
            <>
              Ban era:{" "}
              <Link prefetch={false} className="link" href={`/trends?${filtersQuery({ ...f, from: lastBan.date.slice(0, 7), to: last }, keep)}`}>
                since the {lastBan.card} ban ({dateLabel(lastBan.date)})
              </Link>
              .{" "}
            </>
          )}
          <Link prefetch={false} className="link" href="/methodology">
            How shares are counted
          </Link>
        </PageHeader>
      </div>

      {meta.total === 0 ? (
        <p className="panel pt-3">No decks match these filters.</p>
      ) : (
        <>
          <Section
            id="h-sm"
            title={<>Top {panels.length} archetypes, {unit} by {unit}</>}
            note={
              <>
                {scale === "same"
                  ? "Same scale in every panel: compare sizes directly."
                  : "Each panel on its own scale: compare shapes, not sizes."}{" "}
                {headLabel && `The figure by each name is its share in ${headLabel}${partial.some(Boolean) ? ` (${monthLabel(partialMonth!)} is still filling in)` : ""}; panels in that order. `}
                {bansIn.length > 0 && `Dashed vertical line: ban-list change (${bansIn.map((b) => `${b.card} ${b.change} ${dateLabel(b.date)}`).join("; ")}; see `}
                {bansIn.length > 0 && (
                  <>
                    <Link prefetch={false} className="link" href={`/bans?${query}`}>
                      Ban watch
                    </Link>
                    ).{" "}
                  </>
                )}
                {weak.some(Boolean) && `Shaded: ${unit}s with few decks (under ${Math.round(WEAK_SHARE * 100)}% of a typical ${unit}, e.g. still filling in); read with care.`}
              </>
            }
            aside={
              <PrefsScope group="trends" keys={allowWeek ? ["gran", "scale"] : ["scale"]} className="flex flex-wrap gap-2">
                {allowWeek && (
                  <Segmented
                    label="Granularity"
                    options={[
                      { label: "Month", href: self({ gran: null }), active: gran === "month" },
                      { label: "Week", href: self({ gran: "week" }), active: gran === "week" },
                    ]}
                  />
                )}
                <Segmented
                  label="Scale"
                  options={[
                    { label: "Same scale", href: self({ scale: null }), active: scale === "same" },
                    { label: "Own scale", href: self({ scale: "own" }), active: scale === "own" },
                  ]}
                />
              </PrefsScope>
            }
            headClassName="mb-4 flex flex-wrap items-start justify-between gap-3"
          >
            <SmallMultiples months={months} panels={panels} bans={bansIn} scale={scale} gran={gran} weak={weak} partial={partial} headline={head >= 0 ? head : undefined} caption={`${gran === "week" ? "Weekly" : "Monthly"} share of the top archetypes`} />
          </Section>

        </>
      )}

      <Section
        id="h-cmp"
        title="Compare two periods"
        note={
          <>
            Share in <b>A</b> ({aLabel}, {totalA.toLocaleString("en")} decks) vs <b>B</b> ({bLabel}, {totalB.toLocaleString("en")} decks), with
            the filters above. Changes in grey are within normal variation (two-proportion test, 95%).
          </>
        }
        noteClassName="mt-1 mb-4 max-w-[80ch]"
      >
        <div className="mb-3 flex flex-wrap gap-2">
          {presets.map((p) => {
            const active = p.a.join() === cmpA.join() && p.b.join() === cmpB.join();
            return (
              <Link
                key={p.label}
                prefetch={false}
                scroll={false}
                href={self({ a: p.a.join(".."), b: p.b.join("..") })}
                aria-current={active ? "true" : undefined}
                className={`inline-flex min-h-9 items-center rounded-[4px] border px-3 text-[14px] ${active ? "border-ink bg-ink font-semibold text-bg" : "border-control bg-surface text-ink-2 hover:bg-sunken hover:text-ink"}`}
              >
                {p.label}
              </Link>
            );
          })}
        </div>
        <AutoSubmitForm action="/trends" className="mb-4 flex flex-wrap items-end gap-3">
          {[...new URLSearchParams(filtersQuery(f, keep))]
            .filter(([k]) => k !== "a" && k !== "b")
            .map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
          <RangePicker name="a" label="A" value={cmpA} months={allMonths} cls={rangeSel} />
          <RangePicker name="b" label="B" value={cmpB} months={allMonths} cls={rangeSel} />
          <noscript>
            <button type="submit" className="btn min-h-9 px-3.5 text-[14px]">
              Compare
            </button>
          </noscript>
        </AutoSubmitForm>
        <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
          <div className="min-w-0">
            <h3 className="mb-1 text-[19px] leading-[1.25]">Biggest moves ({MIN_DECKS}+ decks)</h3>
            <MoveList title="Rising" items={big.filter((x) => x.c.b > x.c.a).slice(0, 5)} query={query} />
            <MoveList title="Falling" items={big.filter((x) => x.c.b < x.c.a).reverse().slice(0, 5)} query={query} />
          </div>
          <div className="min-w-0">
            <h3 className="mb-2 text-[19px] leading-[1.25]">All archetypes with {MIN_DECKS}+ decks</h3>
            <TableScroll label="All archetypes, scrolls sideways" className="border-b border-line">
              <table className="data-table">
                <caption className="sr-only">Share in A and B per archetype, with change and significance</caption>
                <thead>
                  <tr>
                    <th scope="col" className="pr-2">
                      Archetype
                    </th>
                    <th scope="col" className="px-2 text-right">
                      A
                    </th>
                    <th scope="col" className="px-2 text-right">
                      B
                    </th>
                    <th scope="col" className="pl-2 text-right">
                      Change
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {big.map(({ a, c }) => (
                    <tr key={a.slug}>
                      <th scope="row" className="py-2 pr-2 text-left font-semibold">
                        <Link prefetch={false} className="link" href={archetypePath(a.slug, query)}>
                          {a.name}
                        </Link>
                      </th>
                      <td className="num px-2 py-2 text-right whitespace-nowrap">
                        {pct(c.a)} <span className="text-[12.5px] text-muted">({c.nA})</span>
                      </td>
                      <td className="num px-2 py-2 text-right whitespace-nowrap">
                        {pct(c.b)} <span className="text-[12.5px] text-muted">({c.nB})</span>
                      </td>
                      <td className="py-2 pl-2 text-right whitespace-nowrap">
                        <ChangeChip delta={c.b - c.a} significant={c.significant} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {(appeared.length > 0 || vanished.length > 0) && (
              <p className="mt-3 text-[14px] text-ink-2">
                {appeared.length > 0 && (
                  <>
                    <b>New in B:</b> {appeared.slice(0, 8).map((x) => `${x.a.name} (${x.c.nB})`).join(", ")}
                    {appeared.length > 8 ? ` and ${appeared.length - 8} more` : ""}.{" "}
                  </>
                )}
                {vanished.length > 0 && (
                  <>
                    <b>Gone in B:</b> {vanished.slice(0, 8).map((x) => `${x.a.name} (${x.c.nA})`).join(", ")}
                    {vanished.length > 8 ? ` and ${vanished.length - 8} more` : ""}.
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}

function RangePicker({ name, label, value, months, cls }: { name: string; label: string; value: [string, string]; months: string[]; cls: string }) {
  return (
    <label className="flex max-w-full flex-col gap-1">
      <span className="micro">Period {label}</span>
      <RangeSelect name={name} value={value} months={months} cls={cls} />
    </label>
  );
}

const RANGE_LENS = [1, 2, 3, 6, 12] as const;
const RANGE_CAPS: Record<(typeof RANGE_LENS)[number], number> = { 1: 24, 2: 12, 3: 16, 6: 12, 12: 12 };

/** One select per period with recent month spans (1, 2, 3, 6, 12 months), capped so long histories don't emit ~1,000 options. */
function RangeSelect({ name, value, months, cls }: { name: string; value: [string, string]; months: string[]; cls: string }) {
  const options: [string, string][] = [];
  const seen = new Set<string>();
  const add = (span: [string, string]) => {
    const k = span.join("..");
    if (seen.has(k)) return;
    seen.add(k);
    options.push(span);
  };
  for (const len of RANGE_LENS) {
    const cap = RANGE_CAPS[len];
    const start = Math.max(len - 1, months.length - cap);
    for (let i = months.length - 1; i >= start; i--) add([months[i - len + 1], months[i]]);
    if (len === 12) {
      for (let i = start - 1; i >= 11; i--) {
        if (months[i].endsWith("-12") && months[i - 11].endsWith("-01")) add([months[i - 11], months[i]]);
      }
    }
  }
  const cur = value.join("..");
  if (!seen.has(cur)) options.unshift(value);
  return (
    <select name={name} defaultValue={cur} className={cls}>
      {[...RANGE_LENS, 0].map((len) => {
        const group = options.filter((o) =>
          len ? monthsBetween(o[0], o[1]).length === len : !(RANGE_LENS as readonly number[]).includes(monthsBetween(o[0], o[1]).length),
        );
        if (!group.length) return null;
        return (
          <optgroup key={len} label={len ? `${len} month${len > 1 ? "s" : ""}` : "Other"}>
            {group.map((o) => (
              <option key={o.join("..")} value={o.join("..")}>
                {monthRangeLabel(o[0], o[1])}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

function MoveList({ title, items, query }: { title: string; items: { a: Archetype; c: Change }[]; query: string }) {
  return (
    <div className="mt-3">
      <h4 className="micro border-b border-rule pb-1.5">{title}</h4>
      <RowList
        items={items}
        rowKey={({ a }) => a.slug}
        rowClassName="items-center gap-2 py-2"
        emptyClassName="py-1.5 text-ui text-muted"
        left={({ a, c }) => (
          <span className="min-w-0">
            <Link prefetch={false} className="link font-semibold" href={archetypePath(a.slug, query)}>
              {a.name}
            </Link>{" "}
            <span className="num text-small text-muted">
              {pct(c.a)} <Arrow /> {pct(c.b)}
            </span>
          </span>
        )}
        right={({ c }) => <ChangeChip delta={c.b - c.a} significant={c.significant} />}
      />
    </div>
  );
}
