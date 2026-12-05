"use client";

/**
 * Under 1280 px, where the Checks rail is hidden: a bar with the list's numbers ("Main 58/60 · Side 15 · €147 ·
 * €138 to buy · 1 problem", lib/builder.ts barSummary) whose tap opens the checks in a native modal <dialog>
 * (focus stays inside, Esc and a tap on the backdrop close it): the Mana, Checks and Suggestions tabs. Tap only, no
 * dragging. The numbers end with the land figure ("22 lands · T3 land 72%", lib/mana-odds.ts) and the status.
 * openTools() opens the dialog from elsewhere (a group's "Suggestions" link in the list) where the bar shows.
 *   - Phones (under 768 px): the bar is fixed at the bottom, the dialog a bottom sheet. The numbers take two lines
 *     (counts, then prices and problems), in short forms ("58/60 · SB 15") in a bar under 14rem of text (320 px).
 *   - Tablets and small laptops (768–1279 px, main deck and sideboard side by side): the bar sticks under the
 *     site header at the top of the builder, the dialog is a drawer on the right, full height.
 * A list that is not legal (counts or legality: "1 problem") turns the bar the warning colour; notes are advice only.
 * The sheet's and the drawer's header show the same line. While the dialog is open the page behind does not scroll
 * (fixed in place, the position restored on close: iOS scrolls the page under a modal dialog otherwise).
 * Builder renders it before the list, so the sticky bar sits at the top; fixed on phones, its place does not matter.
 *
 *   <PhoneBar summary={barSummary({ … })}>{checks}</PhoneBar>
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Caret } from "@/components/ui/Glyph";
import type { BarPart, BarSummary } from "@/lib/builder";

/** A part in its long form, or its short form in a narrow container (the caller sets `@container`). */
function Part({ p }: { p: BarPart }) {
  if (p.long === p.short) return <span className="whitespace-nowrap">{p.long}</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="@max-[14rem]:hidden">{p.long}</span>
      <span className="@min-[14rem]:hidden">{p.short}</span>
    </span>
  );
}

const joined = (parts: ReactNode[]) => parts.map((p, i) => [i > 0 && <span key={`s${i}`}> · </span>, p]);

/** The summary as two lines (counts, then prices and status), or with `oneLine` as one from 768 px (the bar over the two columns). */
function SummaryLine({ s, oneLine }: { s: BarSummary; oneLine: boolean }) {
  const counts = joined(s.counts.map((p) => <Part key={p.long} p={p} />));
  const rest = joined([
    ...s.prices.map((p) => <Part key={p.long} p={p} />),
    ...(s.mana ? [<Part key="mana" p={s.mana} />] : []),
    ...(s.status
      ? [
          <b key="status" className="font-semibold whitespace-nowrap">
            {s.status.text}
          </b>,
        ]
      : []),
  ]);
  return (
    <span className="@container block min-w-0 flex-1 text-left">
      <span className={oneLine ? "block md:inline" : "block"}>{counts}</span>
      {oneLine && rest.length > 0 && <span className="max-md:hidden"> · </span>}
      <span className={`${oneLine ? "block md:inline" : "block"} max-md:text-[13.5px]`}>{rest}</span>
    </span>
  );
}

/** Keeps the page behind still while `on`: fixed at its scroll position, then put back where it was. */
function useScrollLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const y = window.scrollY;
    const body = document.body.style;
    const before = { position: body.position, top: body.top, width: body.width, paddingRight: body.paddingRight };
    const bar = window.innerWidth - document.documentElement.clientWidth; // keep the width a vanished scrollbar took
    Object.assign(body, { position: "fixed", top: `-${y}px`, width: "100%", paddingRight: bar ? `${bar}px` : before.paddingRight });
    return () => {
      Object.assign(body, before);
      window.scrollTo({ top: y, behavior: "instant" });
    };
  }, [on]);
}

/** The event openTools sends: the bar opens its sheet or drawer (on screens where the rail is hidden). */
const OPEN_EVENT = "build:tools";
/** Opens the tools sheet from elsewhere in the builder (a group's "Suggestions" link); on a wide screen the rail shows them already. */
export function openTools() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export default function PhoneBar({ summary, children }: { summary: BarSummary; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only where the bar shows (under 1280 px); the rail has the tabs above that.
    const show = () => bar.current && bar.current.offsetParent !== null && setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useScrollLock(open);
  const problem = summary.status?.kind === "problem";
  return (
    <>
      <div ref={bar} className="fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-bg px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:sticky md:top-[60px] md:bottom-auto md:z-20 md:mb-4 md:border-t-0 md:px-0 md:pb-2 xl:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className={`btn num mx-auto flex w-full max-w-xl items-center justify-between gap-2 px-3 py-1 text-[15px] leading-snug md:max-w-none md:px-4 ${
            problem ? "border-down bg-down-bg text-down hover:bg-down-bg" : "btn-primary"
          }`}
          aria-label={`Deck tools: ${summary.label}`}
        >
          <SummaryLine s={summary} oneLine />
          <span aria-hidden="true" className="shrink-0 md:hidden">
            Tools <Caret up />
          </span>
          <span aria-hidden="true" className="shrink-0 max-md:hidden">
            Mana, checks, suggestions <Caret className="-rotate-90" />
          </span>
        </button>
      </div>
      <dialog
        ref={ref}
        aria-label="Deck tools"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto max-h-[85vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[6px] border border-control bg-bg px-4 pb-6 text-ink shadow-2xl backdrop:bg-ink/50 md:inset-y-0 md:right-0 md:left-auto md:mx-0 md:h-dvh md:max-h-none md:w-[min(420px,92vw)] md:max-w-none md:rounded-none md:border-y-0 md:border-r-0"
      >
        {/* The dialog has no top padding: the header's own keeps scrolled text from showing above it. */}
        <div className="sticky top-0 z-10 -mx-4 mb-2 flex items-center justify-between gap-3 border-b border-line bg-bg px-4 pt-3 pb-2">
          <p className={`num min-w-0 flex-1 text-[14.5px] leading-snug font-semibold ${problem ? "text-down" : ""}`}>
            <span className="sr-only">{summary.label}</span>
            <span aria-hidden="true" className="flex">
              <SummaryLine s={summary} oneLine={false} />
            </span>
          </p>
          <button type="button" onClick={() => setOpen(false)} className="btn min-h-11 min-w-11 shrink-0 px-3 text-sm">
            Close
          </button>
        </div>
        {open && children}
      </dialog>
    </>
  );
}
