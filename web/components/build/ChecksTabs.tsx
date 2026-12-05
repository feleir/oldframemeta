"use client";

/**
 * The builder's panel as three tabs (desktop rail, tablet drawer and phone sheet alike): Mana (ManaPanel.tsx and
 * DeckStats.tsx, passed as `mana`), Checks (Checks.tsx, passed as children) and Suggestions (Suggestions.tsx, passed as
 * `suggestions`: core cards left out, flex slots, swaps, sideboard plan), one at a time so the rail stays one screen of
 * reading. Mana comes first: it needs no archetype and answers what a list's maker asks first (lands, curve, colours).
 * Builder holds the tab (one for the rail and the sheet, so a group's "Suggestions" link in the list can open it) and
 * keeps it per visitor in localStorage ("build:tab"; the old tab names of the five-tab panel map onto the new ones).
 *
 *   <ChecksTabs tab={tab} onTab={setTab} ideas={6} mana={<ManaPanel … />} suggestions={<Suggestions … />}><Checks … /></ChecksTabs>
 *
 * The tab bar is the shared Segmented control as a tablist (`as="tab"`: role="tab", aria-selected, the arrow keys
 * move between the tabs, Tab goes on into the panel). Ids from useId: the rail and the sheet can both be in the page.
 * `ideas` is the count after "Suggestions" (0: none shown).
 */
import { useId, type ReactNode } from "react";
import Segmented from "@/components/ui/Segmented";
import { readText } from "@/lib/storage";

export const TABS = ["mana", "checks", "ideas"] as const;
export type Tab = (typeof TABS)[number];
export const TAB_KEY = "build:tab";
/** The five-tab panel's names, remembered by earlier visits. */
const OLD: Record<string, Tab> = { stats: "mana", flex: "ideas", side: "ideas", swaps: "ideas" };

/** The remembered tab (Mana when none, or when storage is refused). */
export function readTab(): Tab {
  const t = readText(TAB_KEY);
  return TABS.includes(t as Tab) ? (t as Tab) : (OLD[t] ?? "mana");
}

export default function ChecksTabs({
  tab,
  onTab,
  ideas,
  mana,
  suggestions,
  children,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  ideas: number;
  mana: ReactNode;
  suggestions: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  const tabId = (t: Tab) => `${uid}-tab-${t}`;
  const panelId = `${uid}-panel`;
  const labels: Record<Tab, ReactNode> = {
    mana: "Mana",
    checks: "Checks",
    ideas: `Suggestions${ideas ? ` ${ideas}` : ""}`,
  };
  return (
    <div>
      <Segmented
        as="tab"
        size="lg"
        label="Deck tools"
        className="mb-2 max-w-full [&>button]:px-3"
        options={TABS.map((t) => ({ key: t, id: tabId(t), controls: panelId, label: labels[t], active: tab === t, onClick: () => onTab(t) }))}
      />
      <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === "mana" && mana}
        {tab === "checks" && children}
        {tab === "ideas" && suggestions}
      </div>
    </div>
  );
}
