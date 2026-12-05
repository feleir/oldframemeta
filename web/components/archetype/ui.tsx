// Small presentational pieces used across the archetype tabs (server components).
import ColorPips from "@/components/ui/ColorPips";
import type { ReactNode } from "react";

import { archetypeColorVar, isPinned } from "@/lib/archetype-colors";

// An archetype's chart tint as a CSS variable (themes itself): its pinned colour
// (lib/archetype-colors.ts) or, for the unpinned ones, the first slot's blue rather than the
// neutral grey. Charts draw the line in --ink-2 and use this only for the area under it.
export function archetypeLineColor(name: string): string {
  return isPinned(name) ? archetypeColorVar(name) : "var(--arch-1)";
}

/** Small mono label (kicker over a story, small section titles). */
export function Tag({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`micro ${className}`}>{children}</span>;
}

/** Mana colour symbols (see ColorPips). */
export function Pips({ colors }: { colors: string[] }) {
  return <ColorPips colors={colors.join("")} size={18} />;
}

/** Sparkline on a fixed 0–100% scale, full width of its column (What changed); `bans` marks
 *  ban-list changes with a thin dashed line. */
export function StoryLine({ values, mark, label, bans = [] }: { values: (number | null)[]; mark: number; label: string; bans?: number[] }) {
  const w = 200;
  const h = 40;
  const n = values.length;
  const x = (i: number) => (n > 1 ? 2 + (i / (n - 1)) * (w - 4) : w / 2);
  const y = (v: number) => h - 2 - (v / 100) * (h - 4);
  const segs: string[][] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (cur.length) segs.push(cur);
      cur = [];
    } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (cur.length) segs.push(cur);
  const mv = values[mark];
  return (
    // Stretched to the column (preserveAspectRatio none) at a fixed 40 px height; strokes keep
    // their width, and the dot is a zero-length round-capped line so it stays round.
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label} className="block overflow-visible text-ink-2">
      <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke="var(--faint)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {bans
        .filter((b) => b >= 0 && b < n)
        .map((b) => (
          <line key={b} x1={x(b)} x2={x(b)} y1={0} y2={h} stroke="var(--ban)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        ))}
      {segs.map((s, i) =>
        s.length > 1 ? (
          <polyline key={i} points={s.join(" ")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ) : null,
      )}
      {mv !== null && mv !== undefined && (
        <line x1={x(mark)} x2={x(mark)} y1={y(mv)} y2={y(mv)} stroke="currentColor" strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
}

