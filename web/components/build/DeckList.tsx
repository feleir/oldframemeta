"use client";

/**
 * The builder's list (components/build/Builder.tsx holds the state): main-deck cards grouped by type
 * (lib/decklist.ts groupOf), and the sideboard. Each row: − / count / +, the card (hover image on desktop, a
 * sheet on touch; with `images`, a small card image before it, lazy-loaded), its price and two compact buttons,
 * "I own this" (a tick box) and a move to the other board, on one line; under it, small, how many of the
 * archetype's lists play it.
 * The list shows only the deck's cards: the core cards it leaves out are one line under their group ("Lists also
 * play Lightning Bolt · Suggestions", `missing`), which opens the Suggestions tab (`onIdeas`). Every spell (but those
 * cast for an alternative cost) carries its chance on curve as a small tag ("GG on T3 · 31%", lib/mana-odds.ts tags),
 * in the warning colour when its colours cost it against the lands alone; the tag reads both turn orders
 * ("GG on T4 · 61% play / 71% draw"), and under 70% on the play a line of its own adds the next two turns ("by T5 71%
 * play / 78% draw · T6 78% / 84%"). A row at 0
 * copies (its last copy
 * removed, or just moved: "moved to the sideboard", `moved`) keeps its place while the pointer or focus is on it, so
 * the next row's buttons never slide under a double click; Builder.tsx then drops it (`onSettle` on leaving the row).
 *
 * Prices: the line's total ("€2.32", its title "4× €0.58") and, with several copies, "€0.58 ea" in muted text on
 * the second line; a row at 0 copies shows one copy's price, muted, with "each". Never a bare number that could be
 * either. In a column under 26rem (phones) the whole price goes to the second line ("€2.32 · €0.58 ea"), and under
 * 22rem (a 320–359 px phone) the move button is the ⇄ glyph alone (its label kept), so the card names keep their
 * room (container queries on the column).
 *
 * Layout: from 768 px the main deck and the sideboard are two columns side by side, the sideboard open, each with
 * its own card search on top (`search`); on phones one column, the sideboard a fold under the main deck (open
 * unless folded), and one search above the list with a Main deck | Sideboard toggle (Builder.tsx). Rows are kept dense (a deck
 * is 75 of them): buttons are 32 px on touch screens and 24 px with a mouse (`pointer-fine:`, the WCAG minimum
 * target), so two columns fit beside the checks rail; each has a label for screen readers saying what it does to
 * which card.
 */
import type { ReactNode } from "react";
import CardLink from "@/components/CardLink";
import DeckGroup from "@/components/deck/Group";
import ManaCost from "@/components/ui/ManaCost";
import type { ArchData, CardData, Issue, Line, Staples } from "@/lib/builder";
import type { CardTag } from "@/lib/mana-odds";
import { isBasic, isRawKey, type Board } from "@/lib/cards";
import { GROUPS, groupOf } from "@/lib/decklist";
import { productUrl, type Currency } from "@/lib/currency";
import { pct } from "@/lib/format";
import type { GameFormat } from "@/lib/formats";
import { money } from "@/lib/prices";
import { Arrow } from "@/components/ui/Glyph";
import { useMedia } from "./useMedia";

type Change = (card: { key: string; name: string }, board: Board, delta: number) => void;

/** The width the − / count / + cluster takes. */
const QTY_W = "w-[84px] pointer-fine:w-[64px]";
const BTN_H = "h-8 pointer-fine:h-6";
const ICON_BTN = `flex ${BTN_H} w-8 shrink-0 items-center justify-center rounded-[3px] border pointer-fine:w-6`;

/** A small card image (image_small), or an empty frame of the same size so the names line up. */
function Thumb({ src, name }: { src: string | null | undefined; name: string }) {
  return src ? (
    <img
      src={src}
      alt={name}
      width={28}
      height={39}
      loading="lazy"
      decoding="async"
      className="h-[39px] w-7 shrink-0 rounded-[2px] bg-sunken object-cover"
    />
  ) : (
    <span aria-hidden="true" className="h-[39px] w-7 shrink-0 rounded-[2px] border border-dashed border-line" />
  );
}

export default function DeckList({
  lines,
  cards,
  data,
  staples,
  missing,
  tags,
  onIdeas,
  rowId,
  onSettle,
  issues,
  owned,
  currency,
  format,
  images,
  search,
  sideOpen,
  onSideToggle,
  onChange,
  onMove,
  onOwned,
  moved,
}: {
  lines: Line[];
  cards: Map<string, CardData>;
  data: ArchData | null;
  staples: Staples | null;
  missing: Staples["missing"]; // core cards left out (none when the lists are too few)
  tags: Map<string, CardTag> | null; // main-deck key → on-curve tag
  onIdeas: () => void; // a group's hint: the Suggestions tab
  rowId: (l: { board: Board; key: string }) => string;
  onSettle: () => void; // the pointer or focus left a row: rows at 0 may go
  issues: Issue[];
  owned: Set<string>;
  currency: Currency;
  format: GameFormat;
  images: boolean;
  search: (board: Board) => ReactNode; // the column's card search (CardSearch with `board`), from 768 px
  sideOpen: boolean;
  onSideToggle: (open: boolean) => void;
  onChange: Change;
  onMove: (key: string, from: Board, keyboard: boolean) => void; // keyboard: the click came from a key (focus follows the card)
  onOwned: (key: string, name: string) => void;
  moved: { key: string; from: Board } | null; // the row just moved to the other board, until the next edit
}) {
  const wide = useMedia("(min-width: 768px)");
  const type = (l: { key: string }) => cards.get(l.key)?.type_line ?? null;
  const order = (a: Line, b: Line) => {
    const ca = cards.get(a.key);
    const cb = cards.get(b.key);
    // Lands: non-basic first; spells by mana value; then by name.
    const basic = Number(isBasic(ca?.type_line)) - Number(isBasic(cb?.type_line));
    return basic || (ca?.cmc ?? 99) - (cb?.cmc ?? 99) || a.name.localeCompare(b.name);
  };
  const main = lines.filter((l) => l.board === "main").sort(order);
  const side = lines.filter((l) => l.board === "side").sort(order);
  const rates = {
    main: new Map((data?.main ?? []).map((r) => [r.key, r])),
    side: new Map((data?.side ?? []).map((r) => [r.key, r])),
  };
  const issueOf = new Map(issues.map((i) => [i.key, i.text]));
  const groups = GROUPS.map((g) => ({
    group: g,
    lines: main.filter((l) => groupOf(type(l)) === g),
    missing: missing.filter((m) => groupOf(m.type_line) === g),
  })).filter((g) => g.lines.length || g.missing.length);
  const sideCount = side.reduce((a, l) => a + l.qty, 0);

  const row = (l: Line) => (
    <Row
      key={`${l.board}:${l.key}`}
      id={rowId(l)}
      onLeave={onSettle}
      tag={l.board === "main" ? tags?.get(l.key) : undefined}
      line={l}
      card={cards.get(l.key)}
      rate={rates[l.board].get(l.key)}
      total={data?.lists ?? 0}
      thin={staples?.thin ?? true}
      unusual={l.board === "main" && !!staples?.unusual.has(l.key)}
      usual={l.board === "main" ? staples?.counts.get(l.key) : undefined}
      issue={issueOf.get(l.key)}
      own={owned.has(l.key)}
      currency={currency}
      format={format}
      images={images}
      moved={!l.qty && moved?.key === l.key && moved.from === l.board}
      onChange={onChange}
      onMove={onMove}
      onOwned={onOwned}
    />
  );
  const noSide = (
    <p className="py-2 text-[14px] text-muted">{wide ? "No sideboard cards yet." : "No sideboard cards: add them with the search (Sideboard)."}</p>
  );

  return (
    <div className="mt-5 grid items-start gap-x-6 md:mt-4 md:grid-cols-2">
      <div className="@container min-w-0">
        {wide && search("main")}
        {groups.length === 0 && <p className="text-[15px] text-muted">No cards yet: add some with the search above.</p>}
        {groups.map((g) => (
          <DeckGroup key={g.group} title={g.group} count={g.lines.reduce((a, l) => a + l.qty, 0)}>
            {g.lines.map(row)}
            {g.missing.length > 0 && (
              <li className="py-1">
                <button
                  type="button"
                  onClick={onIdeas}
                  className="w-full text-left text-[13px] leading-snug text-muted hover:text-ink"
                  aria-label={`Suggestions: ${g.missing.length === 1 ? "a core card" : `${g.missing.length} core cards`} of the lists not in this group: ${g.missing.map((m) => m.name).join(", ")}`}
                >
                  Lists also play{" "}
                  {g.missing.slice(0, 2).map((m, i) => (
                    <span key={m.key}>
                      {i > 0 && ", "}
                      <span className="text-ink-2">{m.name}</span> <span className="num">({pct(m.lists / (data?.lists || 1), 0)})</span>
                    </span>
                  ))}
                  {g.missing.length > 2 && ` and ${g.missing.length - 2} more`} · <span className="underline underline-offset-2">Suggestions</span>
                </button>
              </li>
            )}
          </DeckGroup>
        ))}
      </div>
      {wide ? (
        <div className="@container min-w-0">
          {search("side")}
          <DeckGroup title="Sideboard" count={sideCount}>
            {side.map(row)}
          </DeckGroup>
          {!side.length && <div className="-mt-5">{noSide}</div>}
        </div>
      ) : (
        <details open={sideOpen} onToggle={(e) => onSideToggle((e.currentTarget as HTMLDetailsElement).open)} className="@container mt-2 min-w-0">
          <summary className="flex min-h-11 cursor-pointer items-baseline justify-between border-b border-rule pb-1">
            <span className="font-serif text-[17px] font-semibold">Sideboard</span>
            <span className="num text-[13px] text-muted">{sideCount}</span>
          </summary>
          {side.length ? <ul>{side.map(row)}</ul> : noSide}
        </details>
      )}
    </div>
  );
}

function Row({
  id,
  onLeave,
  tag,
  line,
  card,
  rate,
  total,
  thin,
  unusual,
  usual,
  issue,
  own,
  currency,
  format,
  images,
  moved,
  onChange,
  onMove,
  onOwned,
}: {
  id: string;
  onLeave: () => void;
  tag: CardTag | undefined;
  line: Line;
  card: CardData | undefined;
  rate: { lists: number; copies: number } | undefined;
  total: number;
  thin: boolean;
  unusual: boolean;
  usual: number | undefined;
  issue: string | undefined;
  own: boolean;
  currency: Currency;
  format: GameFormat;
  images: boolean;
  moved: boolean;
  onChange: Change;
  onMove: (key: string, from: Board, keyboard: boolean) => void; // keyboard: the click came from a key (focus follows the card)
  onOwned: (key: string, name: string) => void;
}) {
  const { name, qty, board, key } = line;
  const c = { key, name };
  const price = card?.price ?? null;
  const basic = isBasic(card?.type_line);
  const lists = rate?.lists ?? 0;
  const where = board === "main" ? "lists" : "sideboards";
  const other = board === "main" ? "sideboard" : "main deck";
  const qtyBtn = `${ICON_BTN} border-line text-[16px] leading-none hover:bg-sunken`;
  // An unknown card has no lists to count; its issue says what to do.
  const showRate = total > 0 && !basic && !(issue && isRawKey(key));
  const each = price === null ? "" : money(price, currency);
  const priceEl =
    price === null ? (
      <span className="text-muted">–</span>
    ) : (
      <a
        className={`hover:underline ${qty === 0 ? "text-muted" : ""}`}
        href={productUrl(currency, card?.product_id ?? null, name)}
        target="_blank"
        rel="noopener noreferrer"
        title={qty > 1 ? `${qty}× ${each}` : `${each} each`}
      >
        {qty === 0 ? (
          <>
            {each} <span className="text-[12px]">each</span>
          </>
        ) : (
          money(price * qty, currency)
        )}
      </a>
    );
  // One copy's price beside a line total of several, so the total never reads as a unit price.
  const eachEl = price !== null && qty > 1 && <span className="text-[12px] text-muted">{each} ea</span>;
  return (
    <li id={id} onPointerLeave={qty === 0 ? onLeave : undefined} onBlur={qty === 0 ? onLeave : undefined} className={`border-b border-line py-0.5 ${qty === 0 ? "opacity-60" : ""}`}>
      <div className="flex items-center gap-2">
        <div className={`flex ${QTY_W} shrink-0 items-center`}>
          <button type="button" className={qtyBtn} onClick={() => onChange(c, board, -1)} aria-label={`Remove one ${name} (now ${qty})`}>
            −
          </button>
          <span className="num flex-1 text-center text-[14px] font-semibold" aria-hidden="true">
            {qty}
          </span>
          <button type="button" className={qtyBtn} onClick={() => onChange(c, board, 1)} aria-label={`Add one ${name} (now ${qty})`}>
            +
          </button>
        </div>
        {images && <Thumb src={card?.thumb} name={name} />}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2 text-[14px]">
            {isRawKey(key) ? (
              <span className="min-w-0 truncate">{name}</span>
            ) : (
              <CardLink name={name} format={format} image={card?.image ?? null} className="min-w-0 truncate" />
            )}
            <span className="max-sm:hidden">
              <ManaCost cost={card?.mana_cost} size={13} />
            </span>
            {moved ? (
              <span className="ml-auto shrink-0 pl-1 text-[12.5px] text-muted italic">
                <span className="@max-[22rem]:hidden">moved to the {other}</span>
                <span className="@min-[22rem]:hidden"><Arrow /> {board === "main" ? "sideboard" : "main"}</span>
              </span>
            ) : (
              <>
                <span className="num ml-auto shrink-0 pl-1 text-right text-[13.5px] text-ink-2 @max-[26rem]:hidden">{priceEl}</span>
                <span className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    aria-pressed={own}
                    onClick={() => onOwned(key, name)}
                    className={`${ICON_BTN} ${own ? "border-ink bg-ink text-bg" : "border-line text-muted hover:bg-sunken hover:text-ink"}`}
                    aria-label={`I own ${name}`}
                    title={own ? "Ticked as owned" : "I own this"}
                  >
                    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
                      {!own && <rect x="1.5" y="1.5" width="13" height="13" rx="2" opacity="0.8" />}
                      {own && <path d="M3.5 8.5l3 3 6-7" strokeWidth="2.2" />}
                    </svg>
                  </button>
                  <button
                    type="button"
                    id={`move-${board}-${key}`}
                    onClick={(e) => onMove(key, board, e.detail === 0)}
                    disabled={qty === 0}
                    className={`flex ${BTN_H} min-w-8 shrink-0 items-center justify-center rounded-[3px] pointer-fine:min-w-6 border border-line px-1.5 text-[12px] whitespace-nowrap text-ink-2 hover:bg-sunken disabled:opacity-40`}
                    aria-label={`Move ${name} to the ${other}`}
                    title={`Move to the ${other}`}
                  >
                    <span aria-hidden="true" className="inline-flex items-center gap-0.5">
                      <svg
                        viewBox="0 0 16 16"
                        className="h-3.5 w-3.5 shrink-0"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M3 5.5h10M10.5 3l2.5 2.5-2.5 2.5M13 10.5H3M5.5 8L3 10.5 5.5 13" />
                      </svg>
                      <span className="@max-[22rem]:hidden">{board === "main" ? "Side" : "Main"}</span>
                    </span>
                  </button>
                </span>
              </>
            )}
          </div>
          {/* Under 26rem (phones) the tag takes a line of its own: beside the lists and the price it would run into them. */}
          {tag && (
            <span
              className={`num mb-0.5 table rounded-[3px] px-1 text-[12px] leading-tight whitespace-nowrap @min-[26rem]:hidden ${tag.warn ? "bg-down-bg text-down" : "border border-line text-ink-2"}`}
            >
              {tag.text}
            </span>
          )}
          <div className="flex items-baseline gap-2 text-[12px] leading-tight">
            {(issue || showRate || tag) && (
              <span className="min-w-0">
                {tag && (
                  <span
                    className={`num mr-1.5 inline-block rounded-[3px] px-1 whitespace-nowrap @max-[26rem]:hidden ${tag.warn ? "bg-down-bg text-down" : "border border-line text-ink-2"}`}
                    title={
                      tag.warn
                        ? "The chance to have the lands and colours for it on its turn: its colours make it harder than the lands alone (the Mana tab)"
                        : "The chance to have the lands and colours for it on its turn (the Mana tab)"
                    }
                  >
                    {tag.text}
                  </span>
                )}
                {issue && <span className="font-semibold text-[var(--down)]">{issue}</span>}
                {issue && showRate && <span className="text-muted"> · </span>}
                {showRate && (
                  <span className={thin ? "text-muted opacity-70" : "text-muted"}>
                    {lists} of {total} {where}
                    {unusual ? <b className="font-semibold text-ink-2"> · unusual pick</b> : null}
                    {usual !== undefined ? <span className="text-ink-2"> · most play {usual}</span> : null}
                  </span>
                )}
              </span>
            )}
            {!moved && (
              <span className="num ml-auto shrink-0 text-right text-[13px] text-ink-2">
                <span className="@min-[26rem]:hidden">
                  {priceEl}
                  {eachEl && " · "}
                </span>
                {eachEl}
              </span>
            )}
          </div>
          {tag?.moreText && <p className="num text-[12px] leading-tight text-ink-2">{tag.moreText}</p>}
        </div>
      </div>
    </li>
  );
}
