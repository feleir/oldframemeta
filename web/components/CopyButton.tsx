"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Copying text to the clipboard, the site's one way:
 *
 *   const clip = useClipboard();   clip.copy(text)   clip.state: "idle" | "copied" | "manual"
 *   <CopyButton text={deckText} label="Copy list" />                       a button (`size="xs"` beside small controls)
 *   <CopyFeedback state={clip.state} text={text} copied="List copied …" />  the live region and the fallback box
 *
 * `copy` is not awaited by the caller, so a link that copies on click still opens its tab on that click (a later
 * window.open would be blocked). "copied" falls back to "idle" after `resetMs`. When the clipboard is missing or
 * refused the state is "manual": CopyFeedback then shows the text below, selected, to copy by hand. The live region
 * names what was copied (by default read from the button's label: "Copy list" → "List copied to the clipboard").
 * Why: CopySummary and BuyOnCardmarket each had their own copy of this state machine.
 */
export type CopyState = "idle" | "copied" | "manual";

export function useClipboard(resetMs = 1800) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = (text: string) => {
    if (!navigator.clipboard) {
      setState("manual");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => {
        setState("copied");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setState("idle"), resetMs);
      },
      () => setState("manual"),
    );
  };
  return { state, copy };
}

/** What screen readers hear once the text is on the clipboard: "Copy list" → "List copied to the clipboard". */
export const copiedText = (label: string) => {
  const what = label.replace(/^Copy\s+/i, "") || "Text";
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} copied to the clipboard`;
};

/** The polite live region and, when the clipboard refused, the text in a selected box. */
export function CopyFeedback({ state, text, copied, boxLabel }: { state: CopyState; text: string; copied: string; boxLabel?: string }) {
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? copied : ""}
      </span>
      {state === "manual" && (
        <textarea
          readOnly
          rows={6}
          defaultValue={text}
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
          aria-label={boxLabel}
          className="w-full max-w-md rounded-lg border border-line-strong bg-surface-2 p-2 text-xs text-ink"
        />
      )}
    </>
  );
}

const SIZE = {
  xs: "btn min-h-9 gap-1.5 px-3 text-small font-medium", // beside the hero's links and small controls
  sm: "btn btn-sm", // in a row of .btn-sm actions
} as const;

export default function CopyButton({
  text,
  label,
  copied = copiedText(label),
  title,
  size = "xs",
}: {
  text: string;
  label: string;
  /** What the live region says once copied (default from the label). */
  copied?: string;
  title?: string;
  size?: keyof typeof SIZE;
}) {
  const clip = useClipboard();
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button type="button" onClick={() => clip.copy(text)} className={SIZE[size]} title={title}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
        {clip.state === "copied" ? "Copied" : label}
      </button>
      <CopyFeedback state={clip.state} text={text} copied={copied} />
    </div>
  );
}
