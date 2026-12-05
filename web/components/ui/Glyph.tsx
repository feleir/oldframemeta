/**
 * Symbols the site's fonts lack (Newsreader and IBM Plex have no arrows, ≥, ≈, ⊘ or ⓘ in their
 * latin and latin-ext subsets), drawn as small inline SVGs in currentColor so they never fall back
 * to a system font. Decorative (aria-hidden): the surrounding text carries the meaning, or pass
 * `label` for a visually hidden word. Server and client safe.
 *
 *   All 94 archetypes <Arrow />          "→"   (dir: "left" | "right" | "up" | "down")
 *   Open on Scryfall <Arrow dir="out" /> "↗"   (external link)
 *   Custom <Caret />                     "▾"
 *   <Approx label="about" />€132         "≈"
 *   <BanMark />                          "⊘"   (ban-list change)
 *   <InfoMark />                         "ⓘ"
 *   withArrows("10% in Jan → 30% in Oct") turns "→" inside plain strings into <Arrow />.
 *
 * Change marks (▲ ▼ ■) are CSS shapes: `.chg-up` / `.chg-down` / `.chg-flat` in app/globals.css,
 * rendered by components/ui/ChangeChip.tsx.
 */
import { Fragment, type ReactNode } from "react";

const svg = (size: string, className: string, children: ReactNode, label?: string, viewBox = "0 0 16 16") => {
  const mark = (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
      className={`inline-block shrink-0 ${className}`}
      style={{ verticalAlign: "-0.125em" }}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
  // The label's wrapper is positioned, so its sr-only text stays inside scrolling tables.
  return label ? (
    <span className="relative inline-flex">
      {mark}
      <span className="sr-only">{label}</span>
    </span>
  ) : (
    mark
  );
};

const ARROWS = {
  right: "M2.5 8h11M9.5 4l4 4-4 4",
  left: "M13.5 8h-11M6.5 4l-4 4 4 4",
  up: "M8 13.5v-11M4 6.5l4-4 4 4",
  down: "M8 2.5v11M4 9.5l4 4 4-4",
  out: "M4.5 11.5l7-7M5.5 4.5h6v6",
} as const;

export function Arrow({ dir = "right", className = "", label }: { dir?: keyof typeof ARROWS; className?: string; label?: string }) {
  return svg("0.95em", className, <path d={ARROWS[dir]} />, label);
}

/** Small downward caret (disclosures, dropdown summaries). */
export function Caret({ className = "", up = false }: { className?: string; up?: boolean }) {
  return svg("0.75em", className, <path d={up ? "M3.5 10.5L8 6l4.5 4.5" : "M3.5 6L8 10.5 12.5 6"} strokeWidth={2} />);
}

/** "≈" before an estimate (a deck price with an unpriced card). */
export function Approx({ className = "", label }: { className?: string; label?: string }) {
  return svg("0.8em", className, <path d="M2.5 6.2c1.8-1.6 3.7-1.6 5.5 0s3.7 1.6 5.5 0M2.5 10.8c1.8-1.6 3.7-1.6 5.5 0s3.7 1.6 5.5 0" />, label);
}

/** "⊘": a ban-list change. */
export function BanMark({ className = "", label }: { className?: string; label?: string }) {
  return svg(
    "0.85em",
    className,
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M4.2 11.8l7.6-7.6" />
    </>,
    label,
  );
}

/** "ⓘ": the info button's mark. */
export function InfoMark({ className = "" }: { className?: string }) {
  return svg(
    "1em",
    className,
    <>
      <circle cx="8" cy="8" r="6.4" strokeWidth={1.3} />
      <path d="M8 7.2v4" strokeWidth={1.5} />
      <circle cx="8" cy="4.9" r="0.55" fill="currentColor" stroke="none" />
    </>,
  );
}

/** Plain text with every "→" drawn as <Arrow /> (for strings built in lib/, e.g. What-changed stories). */
export function withArrows(text: string): ReactNode {
  if (!text.includes("→")) return text;
  return text.split("→").map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <Arrow className="mx-px" />}
      {part}
    </Fragment>
  ));
}
