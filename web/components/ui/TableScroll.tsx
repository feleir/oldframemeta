import type { ReactNode } from "react";

/**
 * The wrapper of a table that can be wider than the screen: only it scrolls sideways, never the page
 * (README, .data-table). Focusable, so the keyboard can scroll it, and a labelled region, so a screen
 * reader says what it is: label it after the table, "…, scrolls sideways". Server and client safe.
 *
 *   <TableScroll label="Most played cards, scrolls sideways" className="mt-3"><table className="data-table">…</table></TableScroll>
 *
 * A table that never overflows at 320 px needs no wrapper (it would only add a tab stop). Month
 * tables that should start at the latest month use components/archetype/ScrollArea.tsx.
 */
export default function TableScroll({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div tabIndex={0} role="region" aria-label={label} className={`max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-focus ${className}`.trim()}>
      {children}
    </div>
  );
}
