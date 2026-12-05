"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Arrow } from "@/components/ui/Glyph";

export interface SheetCard {
  name: string;
  image: string | null;
  href: string | null;
}

/**
 * Bottom sheet with a card's image (tap-to-preview on touch screens). A native modal <dialog>:
 * focus stays inside, Esc and a tap on the backdrop close it.
 */
export default function CardSheet({ card, onClose, children }: { card: SheetCard | null; onClose: () => void; children?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (card && !d.open) d.showModal();
    if (!card && d.open) d.close();
  }, [card]);
  return (
    <dialog
      ref={ref}
      aria-label={card ? `${card.name} preview` : "Card preview"}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-[6px] border border-control bg-surface p-4 text-ink shadow-2xl backdrop:bg-ink/50"
    >
      {card && (
        <div className="flex flex-col items-center gap-3">
          <div className="flex w-full items-center justify-between gap-2">
            <h2 className="truncate text-base font-semibold">{card.name}</h2>
            <button
              type="button"
              onClick={onClose}
              className="btn min-h-11 min-w-11 px-3 text-sm"
            >
              Close
            </button>
          </div>
          {card.image && (
            <img src={card.image} alt={card.name} width={488} height={680} className="h-auto w-full max-w-[260px] rounded-[4.75%/3.5%]" />
          )}
          {children}
          {card.href && (
            card.href.startsWith("/") ? (
              <a href={card.href} className="btn btn-primary w-full px-3 text-sm">
                Open the card&apos;s page <Arrow />
              </a>
            ) : (
              <a href={card.href} target="_blank" rel="noopener noreferrer" className="btn btn-primary w-full px-3 text-sm">
                Open on Scryfall <Arrow dir="out" />
              </a>
            )
          )}
        </div>
      )}
    </dialog>
  );
}

/** True on touch-only screens, where hover previews don't exist. */
export function noHover(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
}
