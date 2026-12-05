/**
 * Context bar (docs/ux/PROPOSAL.md §5, rec. #3): range presets + custom months, platform, event size and
 * top-8 toggle, all applied instantly, plus one line saying what you're looking at:
 * "Aug 1 – Oct 27, 2026 · 6,447 decks · 690 events · latest event 27 Oct".
 *
 * Look (docs/design/REVIEW.md §4.5): an unboxed toolbar over a hairline, mono labels (RANGE,
 * PLATFORM …), the provenance line in mono. Tablets and up: two fixed rows (row 1 range and platform/rules,
 * row 2 size, region and placing, which may wrap once below 1024 px; controls have fixed heights),
 * so swapping in the web fonts cannot re-flow it. Phones: a row of chips that opens the controls.
 *
 *   <FilterBar path="/archetypes/burn" filters={f} months={allMonths} />
 *
 * - `months`: every month with data (YYYY-MM), oldest first.
 * - `keep`: extra query parameters of the page to carry along (e.g. { scale: "own" }).
 * - `extra`: more of them as pairs, for repeated names (the card filter's `card=` / `not=`).
 * - `summary={false}` hides the sample line; `summaryLabel` replaces the word "decks" in it.
 * - `region={false}` hides the Region select (pages that ignore it, like /regions); Old School
 *   never shows it (its events carry no country yet), and its Rules select only offers rule
 *   sets with events in the range.
 * All state lives in the URL (from, to, platform, minPlayers, top8, region, rules). Server component.
 */
import PrefsScope, { ResetPrefs } from "@/components/PrefsScope";
import AutoSubmitForm from "@/components/ui/AutoSubmitForm";
import { Caret } from "@/components/ui/Glyph";
import InfoTooltip from "@/components/ui/InfoTooltip";
import Segmented from "@/components/ui/Segmented";
import { dayLabel, dayRange } from "@/lib/dates";
import { activePreset, filterChips, rangePresets, rangeText as rangeLabel } from "@/lib/filter-chips";
import { addMonths, defaultMonths, filtersQuery, monthLabel, RULES_FILTER_OPTIONS, type Filters } from "@/lib/filters";
import { currentFormat } from "@/lib/mode";
import { profile } from "@/lib/formats";
import { CONTEXT_KEYS, contextGroup } from "@/lib/prefs";
import { countries, latestEventDate, rulesets, sampleStats } from "@/lib/queries";

const select = "select min-h-11 text-[14px] md:h-9 md:min-h-9";
// A labelled control: mono label, the control, its ⓘ. Never wraps inside on tablets and up.
const group = "flex shrink-0 flex-wrap items-center gap-2 md:flex-nowrap md:whitespace-nowrap";
const noscriptBtn = "btn min-h-11 px-3 text-[14px] md:h-9 md:min-h-9";

// 8+: small store events count, which is most of what a newcomer plays.
const SIZES = [0, 8, 16, 32, 64, 128];

export default async function FilterBar({
  path,
  filters,
  months,
  keep = {},
  extra = [],
  summary = true,
  region: regionSelect = true,
}: {
  path: string;
  filters: Filters;
  months: string[];
  keep?: Record<string, string>;
  extra?: [string, string][];
  summary?: boolean;
  region?: boolean;
}) {
  const first = months[0];
  const last = months[months.length - 1];
  const withExtra = (q: string) => {
    if (!extra.length) return q;
    const p = new URLSearchParams(q);
    for (const [k, v] of extra) p.append(k, v);
    return p.toString();
  };
  const href = (f: Partial<Filters>) => `${path}?${withExtra(filtersQuery({ ...filters, ...f }, keep))}`;

  const presets = rangePresets(first, last);
  const presetActive = activePreset(filters, presets, last);
  const rangeOptions = presets.map((p) => ({
    label: p.label,
    title: p.title,
    href: href({ from: p.from, to: last }),
    active: p === presetActive,
  }));
  const rangeText = rangeLabel(filters);

  const platformOptions = (["all", "paper", "mtgo"] as const).map((p) => ({
    label: p === "all" ? "All" : p === "paper" ? "Paper" : "MTGO",
    href: href({ platform: p }),
    active: filters.platform === p,
  }));

  const hidden = (omit: string[]) => {
    const p = new URLSearchParams(withExtra(filtersQuery(filters, keep)));
    return [...p].filter(([k]) => !omit.includes(k)).map(([k, v], i) => <input key={`${k}${i}`} type="hidden" name={k} value={v} />);
  };

  const format = await currentFormat();
  const prof = profile(format);
  const byRules = prof.context === "ruleset"; // the second filter: rule set (Old School) or platform
  const showRegion = regionSelect && prof.regions;
  // Only rule sets with events in the range (plus the selected one, so it can be cleared).
  const present = byRules ? new Set((await rulesets(filters, filters.from, filters.to)).map((r) => r.ruleset)) : null;
  const ruleOptions = RULES_FILTER_OPTIONS.filter((r) => !present || present.has(r.key) || r.key === filters.rules);
  // The selects are uncontrolled (defaultValue, so they work without JavaScript): keyed on the filters, they show the
  // values again when the URL changes under them (components/PrefsScope.tsx puts remembered filters back with router.replace).
  const formKey = [filters.from, filters.to, filters.rules ?? "", filters.country ?? "", filters.minPlayers ?? 0].join("|");
  const rulesSelect = (
    <AutoSubmitForm key={formKey} action={path} className={group}>
      {hidden(["rules"])}
      <label className="flex items-center gap-2">
        <span className="micro">Rules</span>
        <select name="rules" defaultValue={filters.rules ?? ""} className={select}>
          <option value="">All rule sets</option>
          {ruleOptions.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <InfoTooltip label="About the rule-set filter">
        Old School events follow different rules: X-point (a 10-point budget on Atlantic rules), Eternal Central, Atlantic,
        Swedish or a local set. The rule set comes from the event name; 7-Points Singleton events are left out.
      </InfoTooltip>
      <noscript>
        <button type="submit" className={noscriptBtn}>
          Apply
        </button>
      </noscript>
    </AutoSubmitForm>
  );

  const s = summary ? await sampleStats(filters, filters.from, filters.to) : null;
  const updated = summary ? await latestEventDate() : null;

  const custom = (
    <details className="plain relative">
      <summary
        className={`flex min-h-11 items-center gap-1.5 rounded-[4px] border px-2.5 text-[14px] whitespace-nowrap md:h-9 md:min-h-0 ${
          presetActive ? "border-control bg-surface text-ink-2 hover:bg-sunken hover:text-ink" : "border-ink bg-ink font-semibold text-bg"
        }`}
      >
        {presetActive ? "Custom…" : rangeText}
        {!presetActive && <Caret />}
      </summary>
      <AutoSubmitForm
        key={formKey}
        action={path}
        className="z-20 mt-1 flex flex-wrap gap-2 rounded-[4px] border border-control bg-surface p-3 md:absolute md:left-0 md:w-max md:shadow-lg"
      >
        {hidden(["from", "to"])}
        {(
          [
            ["from", "From", filters.from],
            ["to", "To", filters.to],
          ] as const
        ).map(([name, label, value]) => (
          <label key={name} className="flex flex-col gap-1">
            <span className="micro">{label}</span>
            <select name={name} defaultValue={value} className={select}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <noscript>
          <button type="submit" className={`${noscriptBtn} self-end`}>
            Apply
          </button>
        </noscript>
      </AutoSubmitForm>
    </details>
  );

  const regionList = showRegion ? await countries() : [];
  const region = showRegion && (
    <AutoSubmitForm key={formKey} action={path} className={group}>
      {hidden(["region"])}
      <label className="flex items-center gap-2">
        <span className="micro">Region</span>
        <select name="region" defaultValue={filters.country ?? ""} className={`${select} max-w-[9.5rem] lg:max-w-[11rem]`}>
          <option value="">Everywhere</option>
          {filters.country && !regionList.some((r) => r.country === filters.country) && <option value={filters.country}>{filters.country}</option>}
          {regionList.map((r) => (
            <option key={r.country} value={r.country}>
              {r.country}
            </option>
          ))}
        </select>
      </label>
      <InfoTooltip label="About the region filter">
        The country comes from the location in the event&apos;s name (about half of all events have one). Online events and
        events without a location drop out when a region is set. <a className="link" href="/regions">Compare regions</a>
      </InfoTooltip>
      <noscript>
        <button type="submit" className={noscriptBtn}>
          Apply
        </button>
      </noscript>
    </AutoSubmitForm>
  );

  const size = (
    <AutoSubmitForm key={formKey} action={path} className={group}>
      {hidden(["minPlayers"])}
      <label className="flex items-center gap-2">
        <span className="micro">Event size</span>
        <select name="minPlayers" defaultValue={filters.minPlayers ? String(filters.minPlayers) : ""} className={select}>
          {(SIZES.includes(filters.minPlayers) ? SIZES : [...SIZES, filters.minPlayers].sort((a, b) => a - b)).map((n) => (
            <option key={n} value={n || ""}>
              {n ? `${n}+ players` : "Any"}
            </option>
          ))}
        </select>
      </label>
      <InfoTooltip label="About the event-size filter">
        Keeps events with at least this many players. MTGTop8-only events have no player count, so they are left
        out when a size is set (about 5% of decks).
      </InfoTooltip>
      <noscript>
        <button type="submit" className={noscriptBtn}>
          Apply
        </button>
      </noscript>
    </AutoSubmitForm>
  );

  const top8 = (
    <span className={group}>
      <span aria-hidden="true" className="micro">
        Placing
      </span>
      <Segmented
        label="Placing"
        options={[
          { label: "All placings", href: href({ top8: false }), active: !filters.top8 },
          { label: "Top 8", href: href({ top8: true }), active: filters.top8 },
        ]}
      />
      <InfoTooltip label="About the top-8 filter">
        Most reported decks are already top-8 finishes (most events only publish their top 8), so this
        filter changes shares less than you might expect.
      </InfoTooltip>
    </span>
  );

  const range = (
    <div className={group}>
      <span aria-hidden="true" className="micro">
        Range
      </span>
      <Segmented label="Date range" options={rangeOptions} />
      {custom}
    </div>
  );
  const platform =
    byRules ? (
      rulesSelect
    ) : (
      <div className={group}>
        <span aria-hidden="true" className="micro">
          Platform
        </span>
        <Segmented label="Platform" options={platformOptions} />
      </div>
    );

  const defFrom = addMonths(last, -(defaultMonths(format) - 1));
  const defaultFrom = defFrom < first ? first : defFrom;
  const filtered =
    filters.from !== defaultFrom ||
    filters.to !== last ||
    filters.minPlayers > 0 ||
    filters.platform !== "all" ||
    filters.top8 ||
    Boolean(filters.country) ||
    Boolean(filters.rules);

  const line = (
    <p className="meta num">
      {s && (
        <>
          {s.decks ? dayRange(s.firstDate, s.lastDate) : rangeText} · {s.decks.toLocaleString("en")} decks · {s.events.toLocaleString("en")} events
          {/* The date of the last load is in the footer too: phones keep this line short. */}
          {updated ? <span className="max-md:hidden"> · latest event {dayLabel(updated)}</span> : ""}
          {filters.clampedFrom ? ` · the data starts in ${monthLabel(first)}, not ${monthLabel(filters.clampedFrom)}` : ""}
        </>
      )}
      <ResetPrefs filtered={filtered} className={`font-sans text-[13px] ${s ? "ml-3" : ""}`} />
    </p>
  );

  const chipText = filterChips(filters, presets, { last, byRules });

  return (
    <PrefsScope
      group={contextGroup(format)}
      keys={CONTEXT_KEYS.filter((k) => k !== "region" || showRegion)}
      first={first}
      last={last}
    >
      {/* `#filters`: the archetype section bar's filter summary links here. */}
      <section id="filters" aria-label="Filters" className="mb-3 border-b border-line pb-2 md:mb-6 md:pb-3">
        {/* Phone: one quiet line of tags (square, like the rest of the system); tap it to open the controls. */}
        <details className="plain md:hidden">
          <summary className="flex min-h-10 flex-wrap items-center gap-1">
            <span className="sr-only">Filters: </span>
            {chipText.map((t) => (
              <span key={t} className="inline-flex min-h-6 items-center rounded-[4px] bg-sunken px-1.5 text-[13px] text-ink-2">
                {t}
              </span>
            ))}
            <span className="ml-auto inline-flex items-center gap-1 text-[14px] font-semibold text-ink underline underline-offset-[3px]">
              Change
              <Caret />
            </span>
          </summary>
          <div className="mt-2 flex flex-col items-start gap-3 border-t border-line pt-3 pb-1">
            {range}
            {platform}
            {size}
            {region}
            {top8}
          </div>
        </details>
        {/* Tablet and desktop: two rows that never wrap. */}
        <div className="hidden flex-col gap-2.5 pt-1 md:flex">
          <div className="flex flex-nowrap items-center gap-x-4 lg:gap-x-6">
            {range}
            {platform}
          </div>
          {/* Below 1024 px: tighter gaps and a narrower Region select, and the row may wrap: on a 768 px iPad its
              16 px touch-screen selects (app/globals.css) make it ~770 px wide, and a row that never wrapped pushed
              the page sideways. One wrap point (Placing to its own line), so the font swap still cannot re-flow it. */}
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 lg:flex-nowrap lg:gap-x-6">
            {size}
            {region}
            {top8}
          </div>
        </div>
        <div className="md:mt-2.5">{line}</div>
      </section>
    </PrefsScope>
  );
}
