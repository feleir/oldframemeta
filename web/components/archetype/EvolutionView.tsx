// The archetype page's list-over-time panel: the evolution table for the main deck or the
// sideboard (`evo=side`), by month or week (`gran=week`) in Premodern, by quarter or year
// (`gran=year`) in Old School, cells as % of lists or average copies (`view=avg`). Cells open the
// matching results further down the page (#results: `month=`, `week=` or `period=`). The table
// shows its first EVO_MAX_ROWS cards (Moving, then Flex) and links to all of them (`rows=all`).
import Link from "next/link";
import type { ReactNode } from "react";
import { BanMark } from "@/components/ui/Glyph";
import PrefsScope from "@/components/PrefsScope";
import CardHeatmap, { CoreChips, type HeatMode } from "@/components/charts/CardHeatmap";
import type { ArchetypeData } from "@/app/archetypes/[slug]/_lib/load";
import { EVO, EVO_RULES, HEAT_STEPS, widenings } from "@/lib/evolution";
import { evolutionState } from "@/lib/evolution-state";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { periodLabel, periodOf, shortMonth, type Gran } from "@/lib/periods";
import type { GameFormat } from "@/lib/formats";
import { archetypePath, one, withQuery } from "@/lib/routes";
import ScrollArea from "./ScrollArea";
import Section from "@/components/ui/Section";
import Segmented from "@/components/ui/Segmented";

export const compactMonth = (m: string) => `${shortMonth(m)} ’${m.slice(2, 4)}`;

// View options remembered per viewer (components/PrefsScope.tsx), per format: the formats offer
// different granularities.
const EVO_KEYS = ["view", "core", "gran", "evo"];
export const evoPrefsGroup = (format: GameFormat) => (format === "oldschool" ? "evolution-os" : "evolution");

const GRAN_LABEL: Record<Gran, string> = { month: "Month", week: "Week", quarter: "Quarter", year: "Year" };
// Cards in the table before "Show all": the ones that moved, then the flex slots. Every card is a
// row of cells (one per period, 20 Old School quarters), most of the page's weight.
const EVO_MAX_ROWS = 30;

/** Board, granularity and the computed evolution, shared by the panel and the What-changed cards (lib/evolution-state.ts). */
export { evolutionState };

/** "month", "week", "quarter" or "year", plural with `n` other than 1. */
export const unitWord = (gran: Gran, n = 1) => (n === 1 ? gran : `${gran}s`);

export default function EvolutionView({
  data,
  sp,
  lead,
  after,
}: {
  data: ArchetypeData;
  sp: SearchParams;
  lead?: ReactNode;
  after?: ReactNode;
}) {
  const { arch, query } = data;
  const { board, gran, grans, keys, evo, short, defaultGran } = evolutionState(data, sp);
  const mode: HeatMode = one(sp.view) === "avg" ? "avg" : "pct";
  const showCore = one(sp.core) === "1";
  const allRows = one(sp.rows) === "all";
  const here = archetypePath(arch.slug, query);
  const state = {
    view: mode === "avg" ? "avg" : undefined,
    core: showCore ? "1" : undefined,
    gran: gran === defaultGran ? undefined : gran,
    evo: board === "side" ? "side" : undefined,
    rows: allRows ? "all" : undefined,
  };
  const unit = gran;
  const span = gran === "month" ? "month (last 12 months)" : `${gran} (last ${keys.length} ${unitWord(gran, keys.length)})`;
  const label = (m: string) => periodLabel(m, gran);
  const heatBans = data.bans
    .filter((b) => keys.includes(periodOf(b.date, gran)))
    .map((b) => ({ month: periodOf(b.date, gran), label: `${b.card} ${b.change} (${b.date})` }));
  const shownRows = evo.rows.moving.length + evo.rows.flex.length + evo.rows.core.length;
  const tableRows = evo.rows.moving.length + evo.rows.flex.length + (showCore ? evo.rows.core.length : 0);
  const boardWord = board === "side" ? "sideboard" : "main deck";
  const lists = evo.lists;
  const link = (extra: Record<string, string | undefined>) => `${withQuery(here, { ...state, ...extra })}#evolution`;

  return (
    <Section
      id="evo-h"
      sectionId="evolution"
      title="The list over time"
      note={
        <>
          {mode === "pct" ? "Share" : "Average copies (when played)"} of {arch.name} lists {mode === "pct" ? "playing each card" : "of each card"} ({boardWord}),
          by {span}. Cards that moved most are on top; basic lands are left out.
        </>
      }
      aside={
      <PrefsScope group={evoPrefsGroup(data.format)} keys={EVO_KEYS} className="mt-3 flex flex-wrap items-start gap-2">
        <Segmented
          label="Board"
          size="roomy"
          scroll
          options={[
            { label: "Main", href: link({ evo: undefined }), active: board === "main" },
            { label: "Sideboard", href: link({ evo: "side" }), active: board === "side" },
          ]}
        />
        <Segmented
          label="Granularity"
          size="roomy"
          scroll
          options={grans.map((g) => ({ label: GRAN_LABEL[g], href: link({ gran: g === defaultGran ? undefined : g }), active: gran === g }))}
        />
        <Segmented
          label="Cell value"
          size="roomy"
          scroll
          options={[
            { label: "% of lists", href: link({ view: undefined }), active: mode === "pct" },
            { label: "Avg copies", href: link({ view: "avg" }), active: mode === "avg" },
          ]}
        />
      </PrefsScope>
      }
      headClassName=""
      className="min-w-0 scroll-mt-20"
    >
      {lead}
      {evo.totalLists === 0 || shownRows === 0 ? (
        <p className="py-6 text-[14px] text-muted">
          No card lists for this archetype in the last {gran === "month" ? "12 months" : `${keys.length} ${unitWord(gran, keys.length)}`}.
        </p>
      ) : (
        <>
          {evo.thin && <ThinNote data={data} gran={gran} grans={grans} link={link} here={here} state={state} />}
          <div className="mt-3">
            <ScrollArea label={`${board === "side" ? "Sideboard" : "Main deck"} evolution table, scrolls sideways`} hint={`Scroll for earlier ${unit}s`}>
              <CardHeatmap
                format={data.format}
                evo={evo}
                mode={mode}
                info={data.info}
                bans={heatBans}
                showCore={showCore}
                monthName={label}
                short={short}
                unit={unit}
                caption={`${arch.name} ${boardWord}: ${mode === "pct" ? "% of lists playing each card" : "average copies when played"}, ${label(keys[0])} – ${label(keys[keys.length - 1])}. Rows grouped Moving, Flex and Core; n = card lists per ${unit}.`}
                cellHref={(m, r) =>
                  `${withQuery(here, { ...state, [gran === "month" || gran === "week" ? gran : "period"]: m, card: r.key, board })}#results`
                }
                maxRows={allRows ? undefined : EVO_MAX_ROWS}
              />
            </ScrollArea>
          </div>
          {tableRows > EVO_MAX_ROWS && (
            <p className="pt-2 text-[13px] text-muted">
              {allRows ? `All ${tableRows} cards shown` : `The first ${EVO_MAX_ROWS} of ${tableRows} cards`} ·{" "}
              <Link prefetch={false} href={link({ rows: allRows ? undefined : "all" })} className="link">
                {allRows ? `Show the first ${EVO_MAX_ROWS}` : `Show all ${tableRows} cards`}
              </Link>
            </p>
          )}
          <PrefsScope group={evoPrefsGroup(data.format)} keys={EVO_KEYS}>
            <CoreChips format={data.format} rows={evo.rows.core} href={link({ core: showCore ? undefined : "1" })} expanded={showCore} unit={unit} thirds={!!evo.blocks} />
          </PrefsScope>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3 text-[12.5px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="num">0{mode === "pct" ? "%" : ""}</span>
              <span className="inline-flex" aria-hidden>
                {HEAT_STEPS.map((c) => (
                  <i key={c} className={`block h-2.5 w-5 ${c}`} />
                ))}
              </span>
              <span className="num">{mode === "pct" ? "100% of lists" : "4+ copies"}</span>
            </span>
            <span className="sm:ml-auto">
              {evo.blocks
                ? `n = card lists that ${unit} (dimmed under ${evo.rules.dimLists}; ${unit}s under ${evo.rules.minLists} have a dashed edge). Rows are grouped, and the change read, on thirds of the lists.`
                : `n = card lists that ${unit} (dimmed under ${evo.rules.dimLists}; ${unit}s under ${evo.rules.minLists} have a dashed edge and are ignored for grouping).`}{" "}
              {evo.thin
                ? `Every ${unit} here has under ${evo.rules.minLists} lists, too few to tell a change from chance: no row is marked as moving or changing.`
                : (
                  <>
                    {/* The marks the rows' ChangeChips draw; read as words, like components/ui/ChangeChip.tsx ChangeKey. */}
                    <span aria-hidden="true">
                      <span className="chg chg-up" />/<span className="chg chg-down" />
                    </span>
                    <span className="sr-only">Coloured triangles</span>: a change beyond chance (two-proportion test, 95%);{" "}
                    <span className="chg chg-flat" aria-hidden="true" />
                    <span className="sr-only">grey square</span>: within it.
                  </>
                )}{" "}
              {lists.some((n) => n > 0 && n < EVO.thinLists) ? `Hatched: under ${EVO.thinLists} lists, too few for a percentage.` : ""}
              {heatBans.length ? (
                <>
                  {" "}
                  <BanMark className="text-ban" /> = ban-list change.
                </>
              ) : (
                ""
              )}{" "}
              Select a cell to see those decks.
            </span>
          </div>
        </>
      )}
      {after}
    </Section>
  );
}

/**
 * Above a table whose every period is thin (under the step's minLists): says so, and offers one-click
 * ways to more lists: a coarser time step when offered, then the filters that narrow the lists
 * (lib/evolution.ts widenings; the range does not apply, the table has its own window).
 */
function ThinNote({
  data,
  gran,
  grans,
  link,
  here,
  state,
}: {
  data: ArchetypeData;
  gran: Gran;
  grans: readonly Gran[];
  link: (extra: Record<string, string | undefined>) => string;
  here: string;
  state: Record<string, string | undefined>;
}) {
  const coarser = gran === "week" && grans.includes("month") ? "month" : gran === "quarter" && grans.includes("year") ? "year" : null;
  const path = here.split("?")[0];
  const options = [
    ...(coarser ? [{ label: `by ${coarser}`, href: link({ gran: coarser === data.defaultGran ? undefined : coarser }) }] : []),
    ...widenings(data.f, data.allMonths[0], false).map((w) => ({ label: w.label, href: `${withQuery(`${path}?${filtersQuery(w.filters)}`, state)}#evolution` })),
  ];
  const min = EVO_RULES[gran].minLists;
  return (
    <p className="mt-3 max-w-[80ch] border-l-2 border-line-strong pl-3 text-[14px] text-ink-2">
      Every {gran} here has fewer than {min} lists, so read the shares as rough: a few lists move them a lot
      {options.length ? ". More lists: " : "."}
      {options.map((o, i) => (
        <span key={o.label}>
          {i > 0 ? " · " : ""}
          <Link prefetch={false} href={o.href} className="link">
            {o.label}
          </Link>
        </span>
      ))}
      {options.length ? "." : ""}
    </p>
  );
}
