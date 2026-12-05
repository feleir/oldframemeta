/**
 * Pinned archetype colours (docs/ux/PROPOSAL.md §7, "Archetype colour system").
 *
 * The 8 most-played archetypes each own one slot of the validated, colour-blind-safe categorical
 * palette (`--arch-1..8` in app/globals.css). Every other archetype is neutral grey.
 * A colour belongs to the archetype, never to its rank, so it is stable across filters and pages.
 * Review the pins twice a year; an archetype that leaves the top 8 keeps its slot until then.
 *
 * The colours themselves live only in app/globals.css (light and dark); Old School pages grey
 * them all there (`html[data-format="oldschool"]`), since these pins are Premodern's top 8.
 *
 * API (safe in server and client components):
 *   archetypeColorVar(nameOrSlug)            -> "var(--arch-N)", themes itself (SVG/CSS, no JS)
 *   archetypeSlot(nameOrSlug)                -> 1..8, or 0 when not pinned
 *   isPinned(nameOrSlug)                     -> boolean
 *   ARCHETYPE_PINS                           -> [name, slot][] in slot order
 *
 * Colour is never the only cue: always pair it with the archetype's name (direct label or legend).
 */
import { slugify } from "./slug";

export const ARCHETYPE_PINS: [string, number][] = [
  ["Stiflenought", 1], // blue
  ["Burn", 2], // orange
  ["Enchantress", 3], // aqua
  ["Goblins", 4], // yellow
  ["Terrageddon", 5], // magenta
  ["Mono Black", 6], // green
  ["Parallax Replenish", 7], // violet
  ["Landstill", 8], // red
];

const BY_SLUG = new Map(ARCHETYPE_PINS.map(([name, slot]) => [slugify(name), slot]));

/** 1..8 for a pinned archetype (by name or slug), 0 otherwise. */
export function archetypeSlot(nameOrSlug: string): number {
  return BY_SLUG.get(slugify(nameOrSlug)) ?? 0;
}

export function isPinned(nameOrSlug: string): boolean {
  return archetypeSlot(nameOrSlug) > 0;
}

/** CSS variable for an archetype's colour (switches with the theme; defined in app/globals.css). */
export function archetypeColorVar(nameOrSlug: string): string {
  return `var(--arch-${archetypeSlot(nameOrSlug)})`;
}
