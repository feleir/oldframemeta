"use client";
/**
 * Native modal <dialog> for managing the player's owned cards in localStorage (`build:owned`).
 * Paste cards (MTGO, Moxfield, Cardmarket or plain "4 Swords to Plowshares" lines parsed by
 * lib/paste.ts), adjust exact copy counts alphabetically, copy/export the list, or clear all.
 *
 * Uses showModal() + closedby="any" with a pointer-position light-dismiss fallback for browsers
 * without HTMLDialogElement.prototype.closedBy (Safari). No redundant role="dialog", aria-modal,
 * manual focus trap, or body scroll lock.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import CopyButton from "@/components/CopyButton";
import { isRawKey, rawName } from "@/lib/cards";
import { cardNameKey } from "@/lib/still-to-pay";
import {
  clearOwnedStore,
  exportOwnedText,
  mergePastedIntoOwned,
  ownedCount,
  removeOwnedTick,
  setOwnedCardQty,
  useOwnedStore,
} from "./useOwnedCards";

const PASTE_PLACEHOLDER = "4 Swords to Plowshares\n2 City of Brass\n4 Lightning Bolt";

export default function MyCardsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useOwnedStore();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const pasteId = useId();
  const [paste, setPaste] = useState("");
  const [status, setStatus] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  // Sync open prop with native showModal() / close().
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      pasteRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for browsers lacking <dialog closedby="any"> (Safari).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const entries = useMemo(() => {
    if (!store) return [];
    return Object.entries(store.cards)
      .filter(([, qty]) => qty > 0)
      .sort(([a], [b]) => a.localeCompare(b));
  }, [store]);

  const extraTicks = useMemo(() => {
    if (!store) return [];
    const namedKeys = new Set(Object.keys(store.cards).map(cardNameKey));
    return store.ticked
      .map((key) => {
        const label = store.tickNames[key] ?? (isRawKey(key) ? rawName(key) : null);
        return { key, label };
      })
      .filter((t) => !t.label || !namedKeys.has(cardNameKey(t.label)))
      .sort((a, b) => (a.label ?? a.key).localeCompare(b.label ?? b.key));
  }, [store]);

  const totalCards = store ? ownedCount(store) : 0;
  const totalCopies = entries.reduce((sum, [, qty]) => sum + qty, 0);
  const exportText = useMemo(() => (store ? exportOwnedText(store) : ""), [store]);

  const handlePasteSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!paste.trim()) {
      setStatus("Paste at least one card line, like “4 Swords to Plowshares”.");
      return;
    }
    const res = mergePastedIntoOwned(paste);
    if (!res.ok) {
      setStatus("This browser refused storage (private window or storage full).");
      return;
    }
    if (res.added === 0 && res.updated === 0) {
      setStatus(
        res.skipped.length
          ? `No cards read (skipped: ${res.skipped.slice(0, 3).map((x) => `“${x}”`).join(", ")}).`
          : "All pasted cards are already in your list at those counts or higher.",
      );
      return;
    }
    const parts = [
      res.added ? `added ${res.added} ${res.added === 1 ? "card" : "cards"}` : "",
      res.updated ? `updated ${res.updated}` : "",
      res.skipped.length ? `skipped ${res.skipped.length}` : "",
    ].filter(Boolean);
    setStatus(`${parts.join(", ")}.`);
    setPaste("");
    setConfirmClear(false);
  };

  const handleStep = (name: string, nextQty: number) => {
    if (!setOwnedCardQty(name, nextQty)) {
      setStatus("This browser refused storage.");
      return;
    }
    setConfirmClear(false);
    setStatus(nextQty <= 0 ? `Removed ${name}.` : `${name}: ${nextQty}.`);
  };

  const handleRemoveTick = (key: string, label: string | null) => {
    if (!removeOwnedTick(key)) {
      setStatus("This browser refused storage.");
      return;
    }
    setConfirmClear(false);
    setStatus(`Removed ${label ?? "ticked card"}.`);
  };

  const handleClear = () => {
    clearOwnedStore();
    setConfirmClear(false);
    setStatus("Cleared all owned cards.");
  };

  const stepBtn =
    "flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border border-line bg-surface text-[15px] leading-none text-ink hover:bg-sunken pointer-fine:h-7 pointer-fine:w-7";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(e) => {
        e.currentTarget.returnValue = "";
        setConfirmClear(false);
        onClose();
      }}
      className="m-auto max-h-[88dvh] w-[min(36rem,calc(100vw-24px))] overflow-hidden overscroll-contain rounded-[6px] border border-control bg-bg p-0 text-ink shadow-2xl open:flex open:flex-col backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-ink/50"
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 id={titleId} className="font-serif text-[22px] leading-tight font-semibold">
            My cards
          </h2>
          <p className="meta mt-0.5 text-[12px]">
            {totalCards === 0
              ? "No cards saved yet"
              : `${totalCards} ${totalCards === 1 ? "card" : "cards"}${totalCopies > 0 ? ` · ${totalCopies} ${totalCopies === 1 ? "copy" : "copies"}` : ""}${extraTicks.length > 0 ? ` · ${extraTicks.length} ticked in builder` : ""}`}
          </p>
        </div>
        <form method="dialog">
          <button type="submit" className="btn min-h-10 px-3 text-[14px]">
            Close
          </button>
        </form>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        <p className="text-[13.5px] leading-snug text-ink-2">
          Stored in this browser only. Budget, Archetypes, and the Deck builder use this list to show what you still need to buy.
        </p>

        <form onSubmit={handlePasteSubmit} className="mt-3">
          <label htmlFor={pasteId} className="micro block">
            Paste cards to add
          </label>
          <textarea
            ref={(el) => {
              pasteRef.current = el;
              if (el) el.setAttribute("autofocus", "");
            }}
            id={pasteId}
            autoFocus
            rows={4}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={PASTE_PLACEHOLDER}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="mt-1.5 block w-full rounded-[4px] border border-control bg-surface px-3 py-2 font-mono text-[13.5px] text-ink placeholder:text-muted"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="submit" className="btn btn-sm btn-primary">
              Add cards
            </button>
            <span className="text-[12.5px] text-muted">Merges into your list, keeping the higher count per card.</span>
          </div>
        </form>

        {status && (
          <p className="mt-2.5 text-[13.5px] text-ink-2" role="status" aria-live="polite">
            {status}
          </p>
        )}

        {entries.length > 0 && (
          <div className="mt-5">
            <h3 className="micro border-b border-rule pb-1">Your collection ({entries.length})</h3>
            <ul>
              {entries.map(([name, qty]) => (
                <li key={name} className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-[14px]">
                  <span className="min-w-0 truncate text-ink">{name}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className={stepBtn}
                      onClick={() => handleStep(name, qty - 1)}
                      aria-label={`Remove one ${name} (now ${qty})`}
                    >
                      −
                    </button>
                    <span className="num w-7 text-center text-[13.5px] font-semibold" aria-hidden="true">
                      {qty}
                    </span>
                    <button
                      type="button"
                      className={stepBtn}
                      onClick={() => handleStep(name, qty + 1)}
                      aria-label={`Add one ${name} (now ${qty})`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={`${stepBtn} ml-1 text-muted hover:text-ink`}
                      onClick={() => handleStep(name, 0)}
                      aria-label={`Remove ${name} from My cards`}
                      title="Remove"
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {extraTicks.length > 0 && (
          <div className="mt-5">
            <h3 className="micro border-b border-rule pb-1">Ticked in Deck builder ({extraTicks.length})</h3>
            <p className="mt-1 text-[12.5px] text-muted">Cards ticked “I own this” in the builder count as all copies owned.</p>
            <ul className="mt-1">
              {extraTicks.map(({ key, label }) => (
                <li key={key} className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-[14px]">
                  <span className="min-w-0 truncate text-ink">{label ?? "Ticked card (from Deck builder)"}</span>
                  <button
                    type="button"
                    className={`${stepBtn} text-muted hover:text-ink`}
                    onClick={() => handleRemoveTick(key, label)}
                    aria-label={`Remove ${label ?? "ticked card"} from My cards`}
                    title="Remove"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {totalCards > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-2.5 sm:px-5">
          {exportText ? <CopyButton text={exportText} label="Copy list" size="xs" /> : <span />}
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <>
                <span className="text-[13.5px] text-ink">Clear all {totalCards}?</span>
                <button type="button" className="btn min-h-9 border-down px-3 text-[13px] text-down" onClick={handleClear}>
                  Clear
                </button>
                <button type="button" className="btn min-h-9 px-3 text-[13px]" onClick={() => setConfirmClear(false)}>
                  Keep
                </button>
              </>
            ) : (
              <button type="button" className="btn min-h-9 px-3 text-[13px] text-ink-2" onClick={() => setConfirmClear(true)}>
                Clear all
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
