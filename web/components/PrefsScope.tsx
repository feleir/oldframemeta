"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { startNavProgress } from "@/components/site/NavProgress";
import { CONTEXT_KEYS, fromSaved, isChoiceLink, mergeGroup, pickGroup, toSaved, type Group } from "@/lib/prefs";
import { inFormat } from "@/lib/routes";
import { readJSON, remove, writeJSON, type StorageArea } from "@/lib/storage";

/**
 * Remembered filters and view options for the controls inside it (the rules are lib/prefs.ts).
 *
 *   <PrefsScope group="context" keys={["from", "to", …]} first="2025-11" last="2026-10">…controls…</PrefsScope>
 *
 * - A choice is saved the moment the visitor makes it: a click on a link to this page with other parameters (a
 *   segmented control) or a change in a form (a select), read from where the control leads. Saving does not wait
 *   for the new page: it used to, within 15 seconds of the click, so a click elsewhere while the page loaded
 *   (Top 8, then Archetypes in the header) or a slow page lost the choice. Links to other pages inside the scope
 *   (a tooltip's "Compare regions") are not choices.
 * - Two layers (lib/prefs.ts): the visitor's choice in localStorage ("premodern:prefs"), and what this tab is
 *   looking at in sessionStorage ("premodern:prefs-tab"; every page with the group's parameters updates it).
 *   Section links carry the tab's filters (`useCarried`, components/site/CarryLink.tsx), so moving around keeps
 *   them without a second render.
 * - A page opened with none of the group's parameters gets the tab's, else the saved choice (one `router.replace`
 *   for all groups on the page). Parameters in the URL always win.
 * Storage failures (private mode, blocked storage) are ignored: the page works as before.
 */
const STORE = "premodern:prefs";
const TAB = "premodern:prefs-tab";

type Saved = Record<string, Group>;

function load(area: StorageArea): Saved {
  return readJSON<Saved>(area === "local" ? STORE : TAB, {}, area);
}

function store(area: StorageArea, s: Saved) {
  writeJSON(area === "local" ? STORE : TAB, s, area);
  window.dispatchEvent(new Event(STORE)); // ResetPrefs and carried links read again
}

export function hasPrefs(): boolean {
  return Object.keys(load("local")).length > 0;
}

export function clearPrefs() {
  remove(STORE);
  remove(TAB, { area: "session" });
  window.dispatchEvent(new Event(STORE));
}

/** The group's parameters this tab is looking at (null on the server, before mount, or none yet): what section links carry. */
export function useCarried(group: string): Group | null {
  const [carry, setCarry] = useState<Group | null>(null);
  useEffect(() => {
    const read = () => setCarry(load("session")[group] ?? null);
    read();
    window.addEventListener(STORE, read);
    return () => window.removeEventListener(STORE, read);
  }, [group]);
  return carry;
}

// One replace for every scope that wants to restore on this page.
let patch: Record<string, string> | null = null;

export default function PrefsScope({
  group,
  keys,
  first,
  last,
  className,
  children,
}: {
  group: string;
  keys: string[];
  first?: string; // first and last month with data (context group: relative ranges)
  last?: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const search = sp.toString();
  const keyList = keys.join(",");

  // A layout effect: the tab's state is up to date before the header's carried links read it (passive effects).
  useLayoutEffect(() => {
    const keys = keyList.split(",");
    const params = new URLSearchParams(search);
    const tab = load("session");
    if (keys.some((k) => params.has(k))) {
      // The URL wins, and is what this tab now looks at.
      store("session", { ...tab, [group]: mergeGroup(tab[group], pickGroup(params, keys), keys) });
      return;
    }
    // The tab's entry, even an empty one (the visitor went back to the defaults), comes before the saved choice.
    const v = group in tab ? fromSaved(tab[group], keys) : fromSaved(load("local")[group], keys, first, last);
    if (!Object.keys(v).length) return;
    if (!patch) {
      patch = {};
      queueMicrotask(() => {
        const p = new URLSearchParams(window.location.search);
        for (const [k, x] of Object.entries(patch!)) p.set(k, x);
        patch = null;
        startNavProgress();
        router.replace(`${pathname}?${p}`, { scroll: false });
      });
    }
    Object.assign(patch, v);
  }, [search, group, keyList, first, last, pathname, router]);

  // Save a choice from where the control leads: the link's query, or the form's values.
  const choose = (params: URLSearchParams) => {
    const keys = keyList.split(",");
    const v = pickGroup(params, keys);
    const saved = load("local");
    store("local", { ...saved, [group]: toSaved(mergeGroup(saved[group], v, keys), last) });
    const tab = load("session");
    store("session", { ...tab, [group]: mergeGroup(tab[group], v, keys) });
  };

  return (
    <div
      className={className}
      onClickCapture={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        const href = a?.getAttribute("href") ?? null;
        if (href && isChoiceLink(href, window.location)) choose(new URL(href, window.location.href).searchParams);
      }}
      onChangeCapture={(e) => {
        const form = (e.target as HTMLInputElement).form;
        if (!form) return;
        const p = new URLSearchParams();
        for (const [k, v] of new FormData(form)) if (typeof v === "string") p.append(k, v);
        choose(p);
      }}
    >
      {children}
    </div>
  );
}

/** "Reset" link: forgets saved filter preferences (keeping theme and format) and reloads the page with default filters. */
export function ResetPrefs({ className = "", filtered }: { className?: string; filtered?: boolean }) {
  const [saved, setSaved] = useState(false);
  const pathname = usePathname();
  const sp = useSearchParams();
  // localStorage is only readable after mount; re-check when the URL changes or a scope saves.
  useEffect(() => {
    const check = () => setSaved(hasPrefs());
    check();
    window.addEventListener(STORE, check);
    return () => window.removeEventListener(STORE, check);
  }, [sp]);
  const urlFiltered = CONTEXT_KEYS.some((k) => Boolean(sp.get(k)));
  const show = saved || ((filtered ?? true) && urlFiltered);
  if (!show) return null;
  return (
    <button
      type="button"
      className={`link ${className}`}
      title="Reset filters to defaults"
      onClick={() => {
        clearPrefs();
        setSaved(false);
        const fmt = sp.get("format") === "oldschool" || document.documentElement.dataset.format === "oldschool" ? "oldschool" : "premodern";
        window.location.assign(inFormat(pathname, fmt));
      }}
    >
      Reset
    </button>
  );
}
