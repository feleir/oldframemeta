"use client";

// Header search: cards and archetypes in both formats, the site's pages and the current format's events (GET
// /api/search, lib/site-search.ts). Pages come first ("budget", "how to play", "ban list"), events last. A button in
// the header (also "/" or Ctrl/⌘+K) opens a modal <dialog> with a combobox; arrow keys move through
// the results, Enter opens one. Each card row says how much it is played in each format (share of
// card lists over the last 12 months, or its ban status) and opens in the current format when the card
// belongs to it, else in the other; the format labels on the row open that format directly.
// Without JavaScript the button is a link to /cards, whose form searches the same way.
// An archetype named by the query ("goblins") is listed above the cards. The card thumbnails load eagerly: lazy
// images in the modal's scroll box (the top layer) could stay blank on iOS until scrolled, and there are 8 small ones.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCombobox, useSearchHits, type SearchResult } from "@/components/ui/combobox";
import ManaCost from "@/components/ui/ManaCost";
import type { GameFormat } from "@/lib/formats";
import { dateLabel } from "@/lib/dates";
import { archetypePath, cardHitPath, eventPath, formatQuery, inFormat } from "@/lib/routes";
import { playLabel } from "@/lib/search";
import { Arrow } from "@/components/ui/Glyph";

const FORMAT_LABEL: Record<GameFormat, string> = { premodern: "Premodern", oldschool: "Old School" };

interface Item {
  key: string;
  href: string;
}

/** `shortcut`: this instance answers "/" and Ctrl/⌘+K (one per page: the header's). */
export default function SiteSearch({ format, shortcut = true }: { format: GameFormat; shortcut?: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const { result: shown, loading, failed } = useSearchHits(q, format, { delay: 120, onResult: () => setActive(0) });

  const open = useCallback(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    requestAnimationFrame(() => input.current?.select());
  }, []);
  const close = () => dialog.current?.close();

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));
      if ((e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        open();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, shortcut]);

  const cardItems: Item[] = (shown?.cards ?? []).map((c) => ({ key: `c:${c.oracle_id}`, href: cardHitPath(c, format) }));
  const archItems: Item[] = (shown?.archetypes ?? []).map((a) => ({
    key: `a:${a.format}:${a.slug}`,
    href: archetypePath(a.slug, formatQuery(a.format)),
  }));
  const pageItems: Item[] = (shown?.pages ?? []).map((pg) => ({ key: `p:${pg.path}`, href: inFormat(pg.path, format) }));
  const eventItems: Item[] = (shown?.events ?? []).map((e) => ({ key: `e:${e.id}`, href: eventPath(e.id, format) }));
  const items: Item[] = [
    ...pageItems,
    ...(shown?.archetypesFirst ? [...archItems, ...cardItems] : [...cardItems, ...archItems]),
    ...eventItems,
    ...(q.trim().length >= 2 ? [{ key: "all", href: inFormat(`/cards?q=${encodeURIComponent(q.trim())}`, format) }] : []),
  ];
  const cb = useCombobox(items.length);
  const { active, setActive, optionProps } = cb;
  const go = (href: string) => {
    close();
    router.push(href);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (cb.onArrows(e, items.length > 0)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const it = items[Math.min(active, items.length - 1)];
      if (it) go(it.href);
    }
  };
  let idx = -1;
  // The two groups, rendered in the order the search chose (lib/search.ts archetypesFirst); `idx` follows that order.
  const cardRows = (shown: SearchResult) => (
    <>
      {shown.cards.length > 0 && (
        <li role="presentation" className="micro px-4 pt-2 pb-1">
          Cards
        </li>
      )}
      {shown.cards.map((c) => {
        const i = ++idx;
        const href = items[i].href;
        return (
          <li
            key={c.oracle_id}
            {...optionProps(i)}
            onMouseMove={() => setActive(i)}
            className={`grid grid-cols-[34px_minmax(0,1fr)] items-center gap-x-3 px-4 py-1.5 ${active === i ? "bg-sunken" : ""}`}
          >
            {c.image_small ? (
              <img src={c.image_small} alt="" width={34} height={47} decoding="async" className="h-[47px] w-[34px] rounded-[2px] bg-sunken" />
            ) : (
              <span className="h-[47px] w-[34px] rounded-[2px] bg-sunken" />
            )}
            <span className="min-w-0">
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  go(href);
                }}
                tabIndex={-1}
                className="flex items-center gap-2 font-semibold text-ink"
              >
                <span className="truncate">{c.name}</span>
                <ManaCost cost={c.mana_cost} size={14} />
              </a>
              <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-muted">
                {c.formats.map((u) => (
                  <a
                    key={u.format}
                    href={inFormat(`/cards/${c.slug}`, u.format)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      go(inFormat(`/cards/${c.slug}`, u.format));
                    }}
                    className={`hover:underline ${u.legality === "banned" ? "text-[var(--ban)]" : ""}`}
                  >
                    <span className="font-mono text-[11.5px] tracking-[0.04em] uppercase">{FORMAT_LABEL[u.format]}</span> {playLabel(u)}
                  </a>
                ))}
              </span>
            </span>
          </li>
        );
      })}
    </>
  );
  // One row of a plain group (pages, events): a title and a muted line, opening `href`.
  const plainRow = (key: string, title: string, note: string) => {
    const i = ++idx;
    const href = items[i].href;
    return (
      <li key={key} {...optionProps(i)} onMouseMove={() => setActive(i)} className={`px-4 py-2 ${active === i ? "bg-sunken" : ""}`}>
        <a
          href={href}
          tabIndex={-1}
          onClick={(e) => {
            e.preventDefault();
            go(href);
          }}
          className="flex items-baseline justify-between gap-3"
        >
          <span className="min-w-0 truncate font-semibold text-ink">{title}</span>
          <span className="shrink-0 text-right text-[12.5px] text-muted">{note}</span>
        </a>
      </li>
    );
  };
  const pageRows = (shown: SearchResult) =>
    shown.pages.length > 0 && (
      <>
        <li role="presentation" className="micro px-4 pt-2 pb-1">
          Pages
        </li>
        {shown.pages.map((pg) => plainRow(`p:${pg.path}`, pg.title, pg.hint))}
      </>
    );
  const eventRows = (shown: SearchResult) =>
    shown.events.length > 0 && (
      <>
        <li role="presentation" className="micro px-4 pt-3 pb-1">
          Events · {FORMAT_LABEL[format]}
        </li>
        {shown.events.map((e) =>
          plainRow(`e:${e.id}`, e.name, [dateLabel(e.date), e.country, e.players ? `${e.players} players` : null].filter(Boolean).join(" · ")),
        )}
      </>
    );
  const archetypeRows = (shown: SearchResult) => (
    <>
      {shown.archetypes.length > 0 && (
        <li role="presentation" className="micro px-4 pt-3 pb-1">
          Archetypes
        </li>
      )}
      {shown.archetypes.map((a) => {
        const i = ++idx;
        const href = items[i].href;
        return (
          <li
            key={`${a.format}:${a.slug}`}
            {...optionProps(i)}
            onMouseMove={() => setActive(i)}
            className={`px-4 py-2 ${active === i ? "bg-sunken" : ""}`}
          >
            <a
              href={href}
              tabIndex={-1}
              onClick={(e) => {
                e.preventDefault();
                go(href);
              }}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="font-semibold text-ink">{a.name}</span>
              <span className="font-mono text-[11.5px] tracking-[0.04em] text-muted uppercase">{FORMAT_LABEL[a.format]}</span>
            </a>
          </li>
        );
      })}
    </>
  );

  return (
    <>
      <Link
        href={inFormat("/cards", format)}
        prefetch={false}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          open();
        }}
        aria-haspopup="dialog"
        aria-keyshortcuts={shortcut ? "/ Control+K Meta+K" : undefined}
        title="Search cards, archetypes, events and pages (/)"
        className={`flex ${shortcut ? "h-11" : "h-10"} shrink-0 items-center gap-2 rounded-[4px] border border-control bg-surface px-2.5 text-[15px] text-ink-2 hover:bg-sunken hover:text-ink min-[360px]:px-3`}
      >
        <SearchIcon />
        <span className="max-[519px]:sr-only">Search</span>
        {shortcut && (
          <kbd
            aria-hidden="true"
            className="hidden rounded border border-line bg-sunken px-1.5 font-mono text-[12px] leading-5 text-muted md:inline"
          >
            /
          </kbd>
        )}
      </Link>
      <dialog
        ref={dialog}
        aria-label="Search cards, archetypes, events and pages"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="fixed inset-x-0 top-[8vh] m-0 mx-auto w-[min(640px,calc(100vw-24px))] max-w-none rounded-[6px] border border-control bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/40"
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <SearchIcon />
          <input
            ref={input}
            type="search"
            {...cb.inputProps(items.length > 0)}
            aria-label="Card, archetype, event or page"
            placeholder="Card, deck, event or page, e.g. Lightning Bolt"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-14 min-w-0 flex-1 bg-transparent text-[17px] text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
          />
          <button type="button" onClick={close} className="btn min-h-9 px-2.5 text-[13px]">
            Esc
          </button>
        </div>
        <div className="max-h-[min(70vh,560px)] overflow-y-auto">
          {q.trim().length < 2 ? (
            <p className="px-4 py-5 text-[14px] text-muted">
              Search every card of Premodern and Old School: where it&apos;s played, copies, price and the decks that placed with it. Archetypes,
              events and the site&apos;s pages (&ldquo;budget&rdquo;, &ldquo;ban list&rdquo;, &ldquo;how to play&rdquo;) too.
            </p>
          ) : !shown ? (
            <p className="px-4 py-5 text-[14px] text-muted">{loading ? "Searching…" : failed ? "Search is unavailable right now." : ""}</p>
          ) : (
            <ul id={cb.listId} role="listbox" aria-label="Results" className="py-1">
              {pageRows(shown)}
              {shown.archetypesFirst ? (
                <>
                  {archetypeRows(shown)}
                  {cardRows(shown)}
                </>
              ) : (
                <>
                  {cardRows(shown)}
                  {archetypeRows(shown)}
                </>
              )}
              {eventRows(shown)}
              {shown.cards.length === 0 && shown.archetypes.length === 0 && shown.pages.length === 0 && shown.events.length === 0 && (
                <li role="presentation" className="px-4 py-4 text-[14px] text-muted">
                  Nothing called &ldquo;{shown.q}&rdquo;: no card, archetype, page or event.
                </li>
              )}
              {(() => {
                const i = ++idx;
                return (
                  <li
                    {...optionProps(i)}
                    onMouseMove={() => setActive(i)}
                    className={`mt-1 border-t border-line px-4 py-2.5 text-[14px] ${active === i ? "bg-sunken" : ""}`}
                  >
                    <a
                      href={items[i]?.href}
                      tabIndex={-1}
                      onClick={(e) => {
                        e.preventDefault();
                        if (items[i]) go(items[i].href);
                      }}
                      className="link"
                    >
                      All results and the most played cards
                    </a>
                  </li>
                );
              })()}
            </ul>
          )}
        </div>
        <p className="border-t border-line px-4 py-2 text-[12px] text-muted max-sm:hidden">
          <kbd className="font-mono"><Arrow dir="up" label="Up" /></kbd> <kbd className="font-mono"><Arrow dir="down" label="Down" /></kbd> to move · <kbd className="font-mono">Enter</kbd> to open · play rates: share of card lists,
          last 12 months
        </p>
      </dialog>
    </>
  );
}

function SearchIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
