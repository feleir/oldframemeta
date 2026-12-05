"use client";

/**
 * The ARIA 1.2 combobox pattern's moving parts, shared by the card-name field (CardCombobox), the builder's card
 * search (build/CardSearch) and the header search (site/SiteSearch). Each keeps its own Enter and Escape (they
 * mean different things: submit the form, add a copy, open a page) and its own option markup.
 *
 *   const cb = useCombobox(options.length, { listId, wrapThroughInput: true });
 *   <input {...cb.inputProps(shown)} onKeyDown={(e) => cb.onArrows(e, shown) || …} />
 *   <ul id={cb.listId} role="listbox">{options.map((o, i) => <li {...cb.optionProps(i)} onMouseMove={() => cb.setActive(i)}>…)}</ul>
 *
 *   const { result, loading, failed } = useSearchHits(q, format, { delay: 150, onResult: () => cb.setActive(0) });
 *
 * useCombobox: the highlighted option (`active`, -1 for none), the open state, the ids (`listId`, option i is
 * `${listId}-${i}`), the input's aria attributes and the arrow keys. `wrapThroughInput`: the highlight starts on
 * none, the first arrow opens the list on the first (↓) or last (↑) option and moving past an end comes back to
 * the field (CardCombobox); otherwise the highlight starts on the first option and wraps from end to end.
 * useSearchHits: GET /api/search for a query of 2+ characters, debounced, the previous request aborted; `result`
 * keeps the query it answers (null until one came), `onResult` runs when one arrives.
 * Why: the three comboboxes each re-implemented the keyboard, the ids and the debounced fetch.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { GameFormat } from "@/lib/formats";
import type { ArchetypeHit, CardHit, EventHit } from "@/lib/search";
import type { PageHit } from "@/lib/search-pages";

export function useCombobox(count: number, { listId, wrapThroughInput = false }: { listId?: string; wrapThroughInput?: boolean } = {}) {
  const auto = useId();
  const id = listId ?? `${auto}-list`;
  const [active, setActive] = useState(wrapThroughInput ? -1 : 0);
  const [open, setOpen] = useState(false);
  const optionId = (i: number) => `${id}-${i}`;

  /** Handles ↑ / ↓ (true when it did). `shown`: whether the list is on screen now. */
  const onArrows = (e: KeyboardEvent<HTMLInputElement>, shown: boolean): boolean => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
    if (!count) return true;
    e.preventDefault();
    const down = e.key === "ArrowDown";
    if (wrapThroughInput) {
      if (!shown) {
        setOpen(true);
        setActive(down ? 0 : count - 1);
        return true;
      }
      // -1 is the field itself: past the last option (or before the first) the highlight goes back there.
      const n = count + 1;
      setActive((a) => ((a + 1 + (down ? 1 : -1) + n) % n) - 1);
      return true;
    }
    if (down) setOpen(true);
    setActive((a) => (a + (down ? 1 : -1) + count) % count);
    return true;
  };

  const inputProps = (shown: boolean) => ({
    role: "combobox" as const,
    "aria-expanded": shown,
    "aria-controls": id,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": shown && active >= 0 && count > 0 ? optionId(Math.min(active, count - 1)) : undefined,
  });
  const optionProps = (i: number) => ({ id: optionId(i), role: "option" as const, "aria-selected": i === active });

  return { listId: id, active, setActive, open, setOpen, optionId, onArrows, inputProps, optionProps };
}

export interface SearchResult {
  q: string;
  cards: CardHit[];
  archetypes: ArchetypeHit[];
  archetypesFirst?: boolean; // list archetypes above cards (lib/site-search.ts); absent in the 503 body
  pages: PageHit[]; // the site's pages (lib/search-pages.ts); [] in the 503 body
  events: EventHit[]; // the current format's tournaments
}

export function useSearchHits(q: string, format: GameFormat, { delay = 150, onResult }: { delay?: number; onResult?: (r: SearchResult) => void } = {}) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const callback = useRef(onResult);
  useEffect(() => {
    callback.current = onResult;
  });
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(query)}&format=${format}`, { signal: ctl.signal });
        const body = await r.json(); // an error answer is JSON too; anything else counts as failed below
        // archetypesFirst was dropped here until Nov 2026, so an archetype named by the query never went above the cards.
        const next: SearchResult = {
          q: query,
          cards: body.cards ?? [],
          archetypes: body.archetypes ?? [],
          archetypesFirst: body.archetypesFirst,
          pages: body.pages ?? [],
          events: body.events ?? [],
        };
        setResult(next);
        setFailed(!r.ok);
        callback.current?.(next);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setFailed(true);
      } finally {
        setLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, format, delay]);
  // A result for an older query still shows while the next one loads; under 2 characters there is none.
  return { result: q.trim().length >= 2 ? result : null, loading, failed };
}
