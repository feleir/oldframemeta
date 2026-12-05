// One-line archetype descriptions: the curated summary from taxonomy/archetypes.csv when there
// is one, else a sentence built from the data (colours, macro type, key cards). The generated
// sentence is skipped where it would be nonsense: the catch-all "Rogue" and "Unclassified"
// archetypes, no key cards, or too few card lists to trust them (lib/thresholds.ts MIN_LISTS).
import { MIN_LISTS } from "./thresholds";

const COLOR = { W: "white", U: "blue", B: "black", R: "red", G: "green" } as const;
const MACRO: Record<string, string> = {
  aggro: "aggro deck",
  tempo: "tempo deck",
  midrange: "midrange deck",
  control: "control deck",
  combo: "combo deck",
};

/** Archetypes that are a bucket, not a deck: never describe them from the data. */
const NO_GENERATED = new Set(["rogue", "unclassified"]);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function colorPhrase(colors: string[]): string {
  const names = colors.map((c) => COLOR[c as keyof typeof COLOR]).filter(Boolean);
  if (names.length === 0) return "Colourless";
  if (names.length === 1) return `Mono-${names[0]}`;
  if (names.length === 2) return cap(`${names[0]}-${names[1]}`);
  return `${names.length}-colour`;
}

function list(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface DescribeInput {
  summary: string | null;
  colors: string[];
  macro: string | null;
  keyCards: string[];
  /** Archetype name; "Rogue" and "Unclassified" get no generated sentence. */
  name?: string | null;
  /** Card lists the key cards were computed from; under MIN_LISTS there is no generated sentence. */
  lists?: number;
}

/**
 * { text, curated }: e.g. "Mono-blue tempo deck built around Stifle, Phyrexian Dreadnought and Daze."
 * `text` is "" when there is nothing worth saying (no curated summary and the generated one is skipped).
 */
export function describeArchetype(o: DescribeInput): { text: string; curated: boolean } {
  if (o.summary?.trim()) return { text: o.summary.trim(), curated: true };
  if (NO_GENERATED.has((o.name ?? "").trim().toLowerCase())) return { text: "", curated: false };
  if (o.keyCards.length === 0 || (o.lists !== undefined && o.lists < MIN_LISTS)) return { text: "", curated: false };
  const kind = MACRO[o.macro ?? ""] ?? "deck";
  return { text: `${colorPhrase(o.colors)} ${kind} built around ${list(o.keyCards.slice(0, 3))}.`, curated: false };
}
