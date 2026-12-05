// The archetype page's evolution as its panel and its What-changed cards show it (components/archetype/
// EvolutionView.tsx, app/archetypes/[slug]/page.tsx): the board (`evo=side`), the granularity, the periods
// shown, the evolution table (lib/evolution.ts evolutionFrom) and its stories (whatChanged). Pure;
// unit-tested in lib/__tests__/evolution-state.test.ts.
//
//   const { board, gran, keys, evo, stories, short } = evolutionState(data, sp);   // data: the page's ArchetypeData
import type { Board } from "./cards";
import { EVO_RULES, evolutionFrom, firstWithLists, whatChanged, type Story } from "./evolution";
import type { SearchParams } from "./filters";
import { periodOf, periodShort, periodSpan, type Gran } from "./periods";
import type { CardCount } from "./queries";
import { one } from "./routes";

/** What evolutionState reads of the archetype page's data (app/archetypes/[slug]/_lib/load.ts ArchetypeData). */
export interface EvolutionData {
  profile: { grans: readonly Gran[] };
  gran: Gran; // the URL's, else the default for this archetype (lib/evolution.ts defaultGran)
  defaultGran: Gran;
  evoMonths: string[];
  evoWeeks: string[];
  evoQuarters: string[];
  evoYears: string[];
  lists: { month: string; date: string }[];
  evoCards: CardCount[];
}

/** "Oct ’26": a month in story text. */
export const compactMonth = (m: string) => periodShort(m, "month", true);

/** Board, granularity and the computed evolution, shared by the panel and the What-changed cards. */
export function evolutionState(data: EvolutionData, sp: SearchParams) {
  const board: Board = one(sp.evo) === "side" ? "side" : "main";
  const grans = data.profile.grans;
  const gran = data.gran;
  const allKeys = { month: data.evoMonths, week: data.evoWeeks, quarter: data.evoQuarters, year: data.evoYears }[gran];
  const at = new Map(allKeys.map((k, i) => [k, i]));
  const allLists = allKeys.map(() => 0);
  for (const l of data.lists) {
    const i = at.get(periodOf(gran === "month" ? l.month : l.date, gran));
    if (i !== undefined) allLists[i] += 1;
  }
  // Quarters and years start at the first period with lists under the filters (a top-8 filter can
  // leave the first ones empty); months and weeks keep their fixed window.
  const cut = gran === "quarter" || gran === "year" ? firstWithLists(allLists) : 0;
  const keys = allKeys.slice(cut);
  const lists = allLists.slice(cut);
  const evo = evolutionFrom(data.evoCards, lists, keys, board, EVO_RULES[gran]);
  const short = (m: string) => periodShort(m, gran);
  // Story text: "Oct ’26", "w/c Oct 26", "Q4 ’26", "2026"; pooled quarters as "Q2–Q4 ’25".
  const storyLabel = gran === "week" ? (m: string) => `w/c ${short(m)}` : gran === "month" ? compactMonth : (m: string) => periodSpan(m, m, gran);
  const stories: Story[] = whatChanged(evo, storyLabel, gran === "quarter" || gran === "year" ? (a, b) => periodSpan(a, b, gran) : undefined);
  return { board, gran, grans, keys, evo, stories, short, defaultGran: data.defaultGran };
}
