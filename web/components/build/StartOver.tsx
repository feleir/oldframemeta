"use client";

/**
 * Where a deck in the builder starts: an archetype's typical list, an empty list from one card (with
 * live /api/search combobox autocomplete), a pasted list (MTGO, Arena, Moxfield or plain text, read
 * by lib/paste.ts in the browser: `onPaste`), or one of this browser's recent decks. Shown as the
 * empty builder's content (`open`), and folded as "Start over" above a deck being edited.
 *
 *   <StartOver archetypes={[{ slug: "burn", name: "Burn" }]} current="burn" format="premodern" params={baseParams(base)} recent={<RecentDecks … />} />
 *
 * Plain GET forms to /build (a full page load, so the new list replaces the one in the page). The deck being
 * replaced is not lost: Builder.tsx keeps it under Recent decks (lib/recent-decks.ts), restored in one click.
 * `params` keeps the comparison filters (range, event size…); the archetype or card replaces the rest.
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useCombobox, useSearchHits, type SearchResult } from "@/components/ui/combobox";
import ManaCost from "@/components/ui/ManaCost";
import { isCatchAll } from "@/lib/builder";
import { profile, type GameFormat } from "@/lib/formats";
import { recentLine, type RecentDeck } from "@/lib/recent-decks";
import { fieldPlayLabel, type CardHit } from "@/lib/search";

const PASTE_EXAMPLE = "4 Goblin Lackey\n4 Goblin Matron\n…\n\nSideboard\n3 Pyroblast";

/** Live card-name combobox for "Start from one card"; falls back to a plain GET input without JS. */
function StartCardCombobox({ format, id }: { format: GameFormat; id: string }) {
  const [value, setValue] = useState("");
  const [dropped, setDropped] = useState<SearchResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { result } = useSearchHits(value, format, {
    onResult: (r) => {
      cb.setActive(r.cards.length ? 0 : -1);
      cb.setOpen(r.cards.length > 0);
    },
  });
  const hits: CardHit[] = result && result !== dropped ? result.cards : [];
  const cb = useCombobox(hits.length, { listId: `${id}-list`, wrapThroughInput: true });
  const { active, setActive, open, setOpen } = cb;
  const shown = open && hits.length > 0;

  const pick = (name: string) => {
    flushSync(() => {
      setValue(name);
      setDropped(result);
      setOpen(false);
      setActive(-1);
    });
    input.current?.form?.requestSubmit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (cb.onArrows(e, shown)) return;
    if (e.key === "Enter" && shown) {
      const choice = active >= 0 ? hits[active] : hits[0];
      if (choice && choice.name !== value) {
        e.preventDefault();
        pick(choice.name);
      }
    } else if (e.key === "Escape") {
      if (shown) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      } else if (value) {
        e.preventDefault();
        setValue("");
      }
    }
  };

  return (
    <span className="relative inline-block max-w-full">
      <label className="sr-only" htmlFor={id}>
        Card name
      </label>
      <input
        ref={input}
        id={id}
        name="card"
        required
        maxLength={141}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        value={value}
        placeholder={profile(format).exampleCard}
        {...cb.inputProps(shown)}
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => hits.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="min-h-11 w-64 max-w-full rounded-[4px] border border-control bg-surface px-3 text-[15px] text-ink"
      />
      <ul
        id={cb.listId}
        role="listbox"
        aria-label="Card name suggestions"
        hidden={!shown}
        className="absolute top-full left-0 z-30 mt-1 max-h-72 w-max max-w-[min(22rem,calc(100vw-32px))] min-w-full overflow-y-auto rounded-[4px] border border-control bg-surface py-1 shadow-lg"
      >
        {shown &&
          hits.map((h, i) => {
            const use = h.formats.find((f) => f.format === format);
            return (
              <li
                key={h.oracle_id}
                {...cb.optionProps(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(h.name);
                }}
                onMouseMove={() => setActive(i)}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-[14px] md:min-h-9 ${i === active ? "bg-ink text-bg" : "text-ink"}`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{h.name}</span>
                  <ManaCost cost={h.mana_cost} size={13} />
                </span>
                <span className={`font-mono text-[11.5px] whitespace-nowrap ${i === active ? "text-bg/80" : "text-muted"}`}>
                  {use ? fieldPlayLabel(use) : "not legal"}
                </span>
              </li>
            );
          })}
      </ul>
      <span className="sr-only" aria-live="polite">
        {open && value.trim().length >= 2
          ? hits.length
            ? `${hits.length} ${hits.length === 1 ? "suggestion" : "suggestions"}, first ${hits[0].name}`
            : "No card by that name"
          : ""}
      </span>
    </span>
  );
}

export default function StartOver({
  archetypes,
  current,
  format,
  params,
  recent,
  open = false,
  compact = false,
  onPaste,
}: {
  archetypes: { slug: string; name: string }[];
  current: string | null; // the archetype the deck is compared with now (preselected)
  format: GameFormat;
  params: [string, string][]; // the comparison filters to keep (lib/builder.ts baseParams), without the archetype
  recent?: ReactNode; // <RecentDecks>, under the forms
  open?: boolean; // the empty builder: shown as it is, not folded
  compact?: boolean; // folded beside My decks above the list: the short title
  onPaste?: (text: string) => string | null; // opens a pasted list; returns why it could not, or null
}) {
  const pasteId = useId();
  const cardId = useId();
  const archId = useId();
  const [pasteError, setPasteError] = useState<string | null>(null);
  const hidden = (
    <>
      {format === "oldschool" && <input type="hidden" name="format" value="oldschool" />}
      {params
        .filter(([k]) => k !== "arch")
        .map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
    </>
  );
  const forms = (
    <>
      <p className="text-[15px] text-ink-2">From an archetype&apos;s typical list:</p>
      <form action="/build" method="get" className="mt-2 flex flex-wrap items-center gap-2">
        {hidden}
        <label className="sr-only" htmlFor={archId}>
          Archetype
        </label>
        <select id={archId} name="arch" className="select min-h-11" defaultValue={current ?? ""} required>
          <option value="" disabled>
            Pick an archetype
          </option>
          {/* Catch-alls (Rogue, Tribal, "Survival - Other") have no typical list worth starting from. */}
          {archetypes
            .filter((a) => !isCatchAll(a.name))
            .map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
        </select>
        <button className="btn btn-primary min-h-11">Load its typical list</button>
      </form>
      <p className="mt-4 text-[15px] text-ink-2">Or an empty list from one card (its card page has the same link):</p>
      <form action="/build" method="get" className="mt-2 flex flex-wrap items-center gap-2">
        {hidden}
        <StartCardCombobox format={format} id={cardId} />
        <button className="btn min-h-11">Start from it</button>
      </form>
      {onPaste && (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            const text = new FormData(e.currentTarget).get("list");
            setPasteError(onPaste(typeof text === "string" ? text : ""));
          }}
        >
          <label htmlFor={pasteId} className="text-[15px] text-ink-2">
            Or paste a list (MTGO, Arena, Moxfield or one card a line; the sideboard after a blank line or a &ldquo;Sideboard&rdquo; line):
          </label>
          <textarea
            id={pasteId}
            name="list"
            required
            rows={5}
            maxLength={20000}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder={PASTE_EXAMPLE}
            className="mt-2 block w-full max-w-xl rounded-[4px] border border-control bg-surface px-3 py-2 font-mono text-[13.5px] text-ink"
          />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button className="btn min-h-11">Open the list</button>
            {pasteError && (
              <span role="alert" className="text-[14px] font-semibold text-ink">
                {pasteError}
              </span>
            )}
          </div>
        </form>
      )}
      {recent}
    </>
  );
  if (open) return forms;
  return (
    <details className="plain mb-4 rounded-[4px] border border-line px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
        {compact ? (
          <>
            Start over<span className="max-sm:hidden">&nbsp;with another list</span>
          </>
        ) : (
          "Start over with another archetype or a card"
        )}
      </summary>
      <div className="pb-3">
        {forms}
        <p className="meta mt-3 text-[12.5px]">The list here is replaced, and kept under Recent decks in this browser.</p>
      </div>
    </details>
  );
}

/**
 * This browser's recent decks, other than the one on screen, newest first: one button each, "Burn · 58 + 15 ·
 * edited 5 min ago", that restores it in place (Builder.tsx restore). Nothing when there are none.
 */
export function RecentDecks({ list, now, onRestore }: { list: RecentDeck[]; now: number; onRestore: (e: RecentDeck) => void }) {
  if (!list.length) return null;
  return (
    <>
      <p className="mt-4 text-[15px] text-ink-2" id="recent-decks">
        Or one of your recent decks:
      </p>
      <ul className="mt-1" aria-labelledby="recent-decks">
        {list.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              onClick={() => onRestore(e)}
              className="num inline-flex min-h-11 cursor-pointer items-center text-left text-[15px] underline decoration-ink/45 underline-offset-[3px] hover:decoration-ink md:min-h-8"
              aria-label={`Restore ${e.label}: ${e.main} main deck, ${e.side} sideboard, ${recentLine(e, now).split(" · ").pop()}`}
            >
              {recentLine(e, now)}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
