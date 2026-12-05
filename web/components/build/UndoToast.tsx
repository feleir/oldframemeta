"use client";

/**
 * The builder's notice after a card leaves the list (its last copy removed): "Removed 4 Lightning Bolt · Undo". Undo
 * puts back every copy the run of "−" took, as one new edit (Builder.tsx putBack). It goes after TOAST_MS, on the next
 * edit, or with ×. Above the phone bar on phones, at the bottom left from 768 px.
 *
 *   <UndoToast removal={removal} onUndo={putBack} onDismiss={() => setRemoval(null)} />
 *
 * Not a live region: Builder's own status line already says "Removed one Lightning Bolt: 0 in the main deck." The
 * notice is the button to take it back, reachable by Tab right after the row it replaced (it is rendered once, fixed).
 */
import { useEffect } from "react";
import type { Board } from "@/lib/cards";

export interface Removal {
  key: string;
  name: string;
  board: Board;
  qty: number; // the copies before the run of removals
}

export const TOAST_MS = 8000;

export default function UndoToast({ removal, onUndo, onDismiss }: { removal: Removal | null; onUndo: (r: Removal) => void; onDismiss: () => void }) {
  useEffect(() => {
    if (!removal) return;
    const t = window.setTimeout(onDismiss, TOAST_MS);
    return () => window.clearTimeout(t);
  }, [removal, onDismiss]);
  if (!removal) return null;
  const where = removal.board === "side" ? " from the sideboard" : "";
  return (
    <div
      data-testid="undo-toast"
      className="fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md items-center gap-3 rounded-[6px] bg-ink py-1.5 pr-1.5 pl-4 text-[14.5px] text-bg shadow-xl md:right-auto md:bottom-6 md:left-6 md:mx-0"
    >
      <span className="min-w-0 flex-1">
        Removed {removal.qty} {removal.name}
        {where}
      </span>
      <button
        type="button"
        onClick={() => onUndo(removal)}
        className="min-h-11 shrink-0 rounded-[4px] px-3 font-semibold underline underline-offset-[3px] hover:bg-bg/15 md:min-h-9"
        aria-label={`Undo: put back ${removal.qty} ${removal.name}`}
      >
        Undo
      </button>
      <button type="button" onClick={onDismiss} className="min-h-11 min-w-11 shrink-0 rounded-[4px] hover:bg-bg/15 md:min-h-9 md:min-w-9" aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}
