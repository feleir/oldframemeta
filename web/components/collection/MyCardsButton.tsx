"use client";
/**
 * Compact "My cards (N)" button that opens MyCardsDialog. Renders "My cards" on the server and
 * during hydration (no mismatch), then appends "(N)" once hydrated if the browser holds owned cards.
 */
import { useState } from "react";
import MyCardsDialog from "./MyCardsDialog";
import { ownedCount, useOwnedStore } from "./useOwnedCards";

const SIZE = {
  sm: "btn btn-sm gap-1.5",
  xs: "btn min-h-9 gap-1.5 px-3 text-small font-medium",
} as const;

export default function MyCardsButton({
  size = "sm",
  className = "",
}: {
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const store = useOwnedStore();
  const count = store ? ownedCount(store) : 0;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={`${SIZE[size]} ${className}`.trim()}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          aria-hidden="true"
          focusable="false"
          className="shrink-0 opacity-80"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2.5" y="3.5" width="8.5" height="10.5" rx="1.5" />
          <path d="M5.5 3.5V2.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H11" />
        </svg>
        <span>
          My cards{count > 0 ? <span className="num"> ({count})</span> : null}
        </span>
      </button>
      <MyCardsDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}
