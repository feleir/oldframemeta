// Game formats the site covers (shared by server and client code; see lib/mode.ts). Both formats
// have the same data (events, decks with card lists, prices) in the same tables, so pages are
// the same code; what still differs between them is in FORMAT_PROFILES, and pages read it from
// there rather than asking which format they are in.
import type { Currency } from "./currency";
import { OLD_SCHOOL_GRANS, PREMODERN_GRANS, type Gran } from "./periods";
import { ceWords, priceLabel } from "./rulesets";

export type GameFormat = "premodern" | "oldschool";
export const FORMATS: { key: GameFormat; label: string }[] = [
  { key: "premodern", label: "Premodern" },
  { key: "oldschool", label: "Old School" },
];
/** The formats' keys, in FORMATS order: the one list of them (SQL takes it as a `text[]` parameter). */
export const GAME_FORMATS: readonly GameFormat[] = FORMATS.map((f) => f.key);

/** Whether `v` names a format. */
export const isGameFormat = (v: unknown): v is GameFormat => typeof v === "string" && (GAME_FORMATS as readonly string[]).includes(v);

/** `v` as a format, or null when it names none (asFormat: Premodern instead). */
export const parseFormat = (v: unknown): GameFormat | null => (isGameFormat(v) ? v : null);

/** The Budget page's steps: the budgets offered, the default one, and the strips' right end for "Any". */
export interface BudgetScale {
  presets: readonly number[];
  default: number;
  anyScale: number;
}

export interface FormatProfile {
  /** The deck sources, as the provenance lines name them. */
  sources: string;
  /** Said after "a share describes what does well at events", when a source covers events partly. */
  coverage: string;
  /** The card the card filter's placeholder suggests (a staple of the format). */
  exampleCard: string;
  /** The printings a deck may use, as price notes name them ("cheapest Cardmarket printing"). */
  printing: string;
  /** Currencies with complete prices; the first one is used when the visitor's choice is not offered. */
  currencies: Currency[];
  /**
   * Collectors' and International Edition printings as a price choice (many Old School events allow
   * them; Power costs a fraction there): on by default when offered, with the currencies that have
   * complete prices then (TCGplayer prices the CE Black Lotus and Mox Sapphire). Null: not offered.
   */
  collectorsEdition: { default: boolean; currencies: Currency[] } | null;
  /**
   * The Budget page (archetypes by median list cost): its budgets (the same round numbers in EUR and
   * USD: different markets, not a conversion), the default one, the right end of its strips for "Any",
   * the priced lists an archetype needs, and the event size of the "cheapest lists that made a top 8".
   * `withoutCE`: other budgets when Collectors' Edition is offered but turned off (original Power
   * costs several times more). Read them with budgetSettings. Null: no Budget page.
   */
  budget: (BudgetScale & { minLists: number; finishPlayers: number; withoutCE?: BudgetScale }) | null;
  /** List-price filter steps (Rogue): the same round numbers in EUR and USD, different markets. */
  pricePresets: readonly number[];
  /** The X-points page (Old School's points budget). */
  xpoints: boolean;
  /** The Matchups page and the archetype page's matchups: needs events with round pairings (TopDeck.gg). */
  matchups: boolean;
  /** The Regions page and the region filter: needs events with a country. */
  regions: boolean;
  /** The second filter: platform (MTGO / paper) or rule set. */
  context: "platform" | "ruleset";
  /** Time steps of the archetype page's evolution, the default first (Old School has fewer decks per month). */
  grans: readonly Gran[];
  /**
   * Archetypes come from the site's classifier (scraper/classify.py: macro type, variant names,
   * source labels), not the source's own label as in Old School.
   */
  classified: boolean;
  /**
   * An archetype's colours from its lists: `inclusion` (non-land cards in most lists) or `copies`
   * (4+ copies per list of a colour's non-land cards; Old School decks run many single copies of
   * restricted cards).
   */
  colorRule: "inclusion" | "copies";
}

export const FORMAT_PROFILES: Record<GameFormat, FormatProfile> = {
  premodern: {
    sources: "tcdecks.net, MTGTop8, mtgo.com and TopDeck.gg",
    coverage: "",
    printing: "printing",
    exampleCard: "Opalescence",
    currencies: ["eur", "usd"],
    collectorsEdition: null,
    budget: { presets: [100, 200, 250, 300, 500], default: 300, anyScale: 1000, minLists: 15, finishPlayers: 32 },
    pricePresets: [100, 200, 300],
    xpoints: false,
    matchups: true,
    regions: true,
    context: "platform",
    grans: PREMODERN_GRANS,
    classified: true,
    colorRule: "inclusion",
  },
  oldschool: {
    sources: "tcdecks.net and TopDeck.gg",
    coverage: " (tcdecks.net lists mostly each event's top 8)",
    printing: "old-frame printing",
    exampleCard: "Serendib Efreet",
    // TCGplayer has no market price for Black Lotus or Mox Sapphire, which most lists play, so USD
    // totals would be thousands off; the USD columns are loaded and ready (scraper/cards.py).
    currencies: ["eur"],
    collectorsEdition: { default: true, currencies: ["eur", "usd"] },
    // Lists cost thousands (Power); with Collectors' Edition counted the median list is about €9,000. Fewer
    // lists per archetype and smaller events than Premodern. Without CE the median list is about €24,000.
    budget: {
      presets: [2500, 5000, 10000, 15000],
      default: 10000,
      anyScale: 25000,
      minLists: 8,
      finishPlayers: 24,
      withoutCE: { presets: [5000, 15000, 30000, 60000], default: 30000, anyScale: 75000 },
    },
    pricePresets: [1000, 5000, 20000],
    xpoints: true,
    matchups: false,
    regions: false,
    context: "ruleset",
    grans: OLD_SCHOOL_GRANS,
    classified: false,
    colorRule: "copies",
  },
};

export function profile(f: GameFormat): FormatProfile {
  return FORMAT_PROFILES[f];
}

/** The Budget page's settings for a format, with the budgets for prices with or without Collectors' Edition. */
export function budgetSettings(f: GameFormat, ce: boolean) {
  const b = FORMAT_PROFILES[f].budget;
  if (!b) return null;
  return !ce && b.withoutCE ? { ...b, ...b.withoutCE } : b;
}

/** Currencies with complete prices in a format, with or without Collectors' Edition counted. */
export function currenciesOf(f: GameFormat, ce: boolean): Currency[] {
  const p = FORMAT_PROFILES[f];
  return ce && p.collectorsEdition ? p.collectorsEdition.currencies : p.currencies;
}

/** The currency prices are shown in: the visitor's, when the format has complete prices in it. */
export function formatCurrency(f: GameFormat, cur: Currency, ce = false): Currency {
  const offered = currenciesOf(f, ce);
  return offered.includes(cur) ? cur : offered[0];
}

/**
 * The printing rule as price notes say it: "cheapest Cardmarket <printing>": "printing" (Premodern), "old-frame
 * printing incl. CE/IE" or "… excl. CE/IE" (Old School, the header's CE/IE choice; lib/rulesets.ts ceWords).
 */
export function printingNote(f: GameFormat, ce: boolean): string {
  const p = FORMAT_PROFILES[f].printing;
  return FORMAT_PROFILES[f].collectorsEdition ? `${p} ${ceWords(ce)}` : p;
}

/**
 * What a list total is priced at, as its label: "cheapest printing" (Premodern); in Old School lib/rulesets.ts
 * priceLabel ("cheapest printing incl. CE/IE" / "excl. CE/IE"), so every Old School total names the same policy.
 */
export function priceBasis(f: GameFormat, ce: boolean): string {
  return FORMAT_PROFILES[f].collectorsEdition ? priceLabel("reprints", ce) : "cheapest printing";
}

/** `v` as a format, Premodern (the site's default) when it names none; parseFormat to refuse instead. */
export function asFormat(v: string | null | undefined): GameFormat {
  return parseFormat(v) ?? "premodern";
}

/** "Premodern" / "Old School" (page titles, descriptions, share images). */
export function formatLabel(f: GameFormat): string {
  return FORMATS.find((x) => x.key === f)?.label ?? "Premodern";
}
