"use client";

/**
 * The builder's card search (components/build/Builder.tsx): the site's search (/api/search, both
 * formats, the current one first) as a combobox. Type, then Enter adds one copy of the highlighted
 * card (the first by default) to the board chosen beside it; arrows move the highlight, Esc closes.
 * Each option says how much of the whole format plays it ("4% of all Premodern lists", lib/search.ts fieldPlayLabel:
 * the field, not the archetype the builder's rows count), or that it is not legal.
 *
 *   <CardSearch format="premodern" onAdd={(hit, board) => …} />               phones: one search, a Main deck | Sideboard toggle
 *   <CardSearch format="premodern" board="side" onAdd={(hit, board) => …} />  from 768 px: one search on top of each column, no toggle
 */
import { useId, useRef, useState } from "react";
import { useCombobox, useSearchHits, type SearchResult } from "@/components/ui/combobox";
import ManaCost from "@/components/ui/ManaCost";
import Segmented from "@/components/ui/Segmented";
import type { Board } from "@/lib/cards";
import type { GameFormat } from "@/lib/formats";
import { fieldPlayLabel, type CardHit } from "@/lib/search";

export default function CardSearch({
  format,
  board: fixed,
  onAdd,
}: {
  format: GameFormat;
  board?: Board; // a search for one board (the two-column list): no toggle, a compact field
  onAdd: (hit: CardHit, board: Board) => void;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  // Cleared after an add, so the last results don't come back with the next query's first letters.
  const [dropped, setDropped] = useState<SearchResult | null>(null);
  const [chosen, setBoard] = useState<Board>("main");
  const board = fixed ?? chosen;
  const input = useRef<HTMLInputElement>(null);
  // Enter pressed before the results came: add the first one when they do.
  const pending = useRef(false);
  const { result } = useSearchHits(q, format, {
    onResult: (r) => {
      cb.setActive(0);
      cb.setOpen(true);
      if (pending.current && r.cards.length) add(r.cards[0], r);
    },
  });
  const hits: CardHit[] = result && result !== dropped ? result.cards : [];
  const cb = useCombobox(hits.length, { listId: `${id}-list` });
  const { active, setActive, open, setOpen } = cb;

  const add = (h: CardHit | undefined, from = result) => {
    if (!h) return;
    pending.current = false;
    onAdd(h, board);
    setQ("");
    setDropped(from);
    setOpen(false);
    input.current?.focus();
  };

  const shown = open && hits.length > 0;
  return (
    <div className={fixed ? "mb-3" : "mt-2"}>
      <div className="flex flex-wrap items-end gap-2">
        <div className={`relative min-w-0 flex-1 ${fixed ? "basis-56" : "basis-40"}`}>
          <label htmlFor={`${id}-q`} className="micro mb-1 block">
            {fixed ? `Add to ${fixed === "main" ? "main deck" : "sideboard"}` : "Add a card"}
          </label>
          <input
            ref={input}
            id={`${id}-q`}
            type="search"
            {...cb.inputProps(shown)}
            aria-describedby={`${id}-help`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            value={q}
            placeholder="Card name, then Enter"
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onFocus={() => hits.length && setOpen(true)}
            onKeyDown={(e) => {
              if (cb.onArrows(e, shown)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (hits.length) add(hits[active] ?? hits[0]);
                else if (q.trim().length >= 2) pending.current = true;
              } else if (e.key === "Escape" && shown) {
                e.preventDefault();
                setOpen(false);
              }
            }}
            className={`${fixed ? "h-9 pointer-coarse:h-11" : "h-11"} w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink`}
          />
          <p id={`${id}-help`} className="sr-only">
            Enter adds one copy of the highlighted card; arrow keys move the highlight.
          </p>
          {shown && (
            <ul
              id={cb.listId}
              role="listbox"
              aria-label="Cards"
              className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-[4px] border border-control bg-surface shadow-lg"
            >
              {hits.map((h, i) => {
                const use = h.formats.find((f) => f.format === format);
                return (
                  <li
                    key={h.oracle_id}
                    {...cb.optionProps(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => add(h)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-[14.5px] ${i === active ? "bg-sunken" : ""}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{h.name}</span>
                      <ManaCost cost={h.mana_cost} size={13} />
                    </span>
                    <span className="meta max-w-[55%] text-right text-[12px]">{use ? fieldPlayLabel(use) : "not legal"}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {!fixed && (
          <Segmented
            as="button"
            label="Add to"
            size="lg"
            options={(["main", "side"] as Board[]).map((b) => ({
              key: b,
              label: b === "main" ? "Main" : "Side",
              "aria-label": b === "main" ? "Main deck" : "Sideboard",
              active: board === b,
              onClick: () => setBoard(b),
            }))}
          />
        )}
      </div>
    </div>
  );
}
