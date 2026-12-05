// Old School 93/94 rule sets: the hand-kept data and pure helpers behind the "Rule sets" table on card
// pages, the comparison on /guide#oldschool, the deck page's Rules check and the builder's RuleSetCheck.
//
// Sources (keep the dates when updating):
//  - "Old School Magic Formats", the community chart on TheChaosOrb.com, last updated January 2025: the five
//    variants Swedish (SWE), Atlantic (ATL), Eternal Central (EC), Pacific (PAC) and Boreal (Canada, BOR): mana burn,
//    Fallen Empires, the 1994 promos, the global restricted list, the per-card limits (Mishra's Workshop, Recall, Strip
//    Mine, Time Vault, Plague Rats), ante cards, and the typical tournament policies on reprints and proxies.
//  - Eternal Central, "Old School Magic 93-94 Rules" (eternalcentral.com/9394rules), last updated 7 September 2019:
//    the legal sets, reprints (original frame and art, non-foil, any language), the 1994 promos, 60 cards / 15 in the
//    sideboard / four of a card counted over both, the seven ante cards it bans, its restricted list.
//  - X-points: the site's own events class (lib/filters.ts RULES_FILTER_OPTIONS "xpoint"): Atlantic rules with a 10-point budget,
//    the points list in the database (taxonomy/oldschool/points.csv, lib/xpoints.ts).
//
//   const swe = rulesetOf("swedish")!
//   cardLimit(swe, "Strip Mine")                            // 1
//   poolStatus(swe, "Hymn to Tourach", ["fem", "ath"])      // "fallen-empires"
//   deckIssues(rulesetOf("ec")!, [{ name: "Recall", qty: 2, board: "main", sets: ["leg"] }]) // [{ kind: "copies", text: "2 Recall (1 allowed)" }, …]
//   issuesLine(issues)                                      // "2 Strip Mine (1 allowed), Hymn to Tourach: Fallen Empires card"
//
// Why here and pure: the rules are a table, every page reads the same one, and the tests pin it to the chart.
// Which printing counts (the price policy) lives here too, with the words every Old School total is labelled with
// (priceLabel) and a card page's one-line legality (cardHeadline); the prices themselves come from lib/queries/rulesets.ts.
import { isBasicName } from "./cards";

/** The rule sets the site knows: the chart's five variants and X-points (Atlantic plus points). */
export type RulesetKey = "swedish" | "atlantic" | "ec" | "pacific" | "boreal" | "xpoint";

/** Copies of a card a deck may play (main deck and sideboard together). */
export type Limit = number | "banned" | "unlimited";

/** Which printings a deck's price uses: the 93/94 printings only (Swedish), or any original-frame reprint too. */
export type PricePolicy = "originals" | "reprints";

export interface Ruleset {
  key: RulesetKey;
  short: string; // the chart's abbreviation
  label: string;
  manaBurn: boolean;
  fallenEmpires: boolean; // Fallen Empires cards allowed
  promos1994: boolean; // Arena, Sewers of Estark, Nalathni Dragon allowed
  limits: Readonly<Record<string, Limit>>; // the cards whose limit differs between variants (the chart's rows)
  pricePolicy: PricePolicy;
  reprints: string; // the usual tournament policy on reprints (guidance, not a rule)
  pointBudget: number | null; // X-points: the budget per deck
  filter: string | null; // the lib/filters.ts RULES_FILTER_OPTIONS key of its events, when the site classifies events as it
}

/** When the hand-kept data was last checked against each source. */
export const SOURCES = [
  { label: "Old School Magic Formats (chart)", by: "TheChaosOrb.com", url: "https://thechaosorb.com", asOf: "January 2025" },
  { label: "Old School Magic 93-94 Rules", by: "Eternal Central", url: "https://www.eternalcentral.com/9394rules/", asOf: "7 September 2019" },
] as const;

/** Restricted (one copy) in every variant. Library of Alexandria and Mind Twist are banned under "Gentlemen's Rules". */
export const GLOBAL_RESTRICTED: readonly string[] = [
  "Ancestral Recall",
  "Balance",
  "Black Lotus",
  "Braingeyser",
  "Channel",
  "Chaos Orb",
  "Demonic Tutor",
  "Library of Alexandria",
  "Mana Drain",
  "Mind Twist",
  "Mox Emerald",
  "Mox Jet",
  "Mox Pearl",
  "Mox Ruby",
  "Mox Sapphire",
  "Regrowth",
  "Sol Ring",
  "Time Walk",
  "Timetwister",
  "Wheel of Fortune",
];

/** "Gentlemen's Rules": a note on the chart, not a variant; these two are banned where a group plays by them. */
export const GENTLEMENS_RULES: readonly string[] = ["Library of Alexandria", "Mind Twist"];

/** Ante cards, banned in every variant outside ante games (the seven Eternal Central lists). */
export const ANTE_CARDS: readonly string[] = ["Bronze Tablet", "Contract from Below", "Darkpact", "Demonic Attorney", "Jeweled Bird", "Rebirth", "Tempest Efreet"];

/** The 1994 promo cards (not in a set of their own); Swedish does not allow them. */
export const PROMOS_1994: readonly string[] = ["Arena", "Nalathni Dragon", "Sewers of Estark"];

/** Scryfall set codes: the 93/94 printings (Alpha, Beta, Unlimited, Arabian Nights, Antiquities, Legends, The Dark). */
// ORIGINAL_SETS and SUMMER_MAGIC: the originals price policy's sets, twinned by scraper/metasql.py RULE_ORIGINAL_SETS
// (card_rules; scraper/tests/test_metasql_tables.py checks).
export const ORIGINAL_SETS: readonly string[] = ["lea", "leb", "2ed", "arn", "atq", "leg", "drk"];
export const SUMMER_MAGIC = "sum";
export const FALLEN_EMPIRES = "fem";
/** A card is in the 93/94 pool when it has a printing in one of these (Fallen Empires only where allowed), or is a 1994 promo. */
export const POOL_SETS: readonly string[] = [...ORIGINAL_SETS, FALLEN_EMPIRES, "3ed", "ced", "cei"];
/** Collectors' and International Collectors' Edition: reprints that are "sometimes treated differently". */
export const COLLECTORS_SETS: readonly string[] = ["ced", "cei"];

const REPRINTS_USUALLY = "Usually allowed: original art, non-foil, old frame, any language or border (Revised, CE/IE, World Championship, Time Spiral…).";

const variant = (r: Omit<Ruleset, "limits"> & { limits?: Ruleset["limits"] }): Ruleset => ({ limits: {}, ...r });

/** The chart's five variants, in its order. */
export const VARIANTS: readonly Ruleset[] = [
  variant({
    key: "swedish",
    short: "SWE",
    label: "Swedish",
    manaBurn: false,
    fallenEmpires: false,
    promos1994: false,
    limits: { "Mishra's Workshop": 1, "Strip Mine": 1 },
    pricePolicy: "originals",
    reprints: "Usually banned: 93/94 printings only, except Summer Magic.",
    pointBudget: null,
    filter: "swedish",
  }),
  variant({
    key: "atlantic",
    short: "ATL",
    label: "Atlantic",
    manaBurn: true,
    fallenEmpires: true,
    promos1994: true,
    limits: { "Strip Mine": 1 },
    pricePolicy: "reprints",
    reprints: REPRINTS_USUALLY,
    pointBudget: null,
    filter: "atlantic",
  }),
  variant({
    key: "ec",
    short: "EC",
    label: "Eternal Central",
    manaBurn: true,
    fallenEmpires: true,
    promos1994: true,
    limits: { Recall: 1, "Time Vault": 1 },
    pricePolicy: "reprints",
    reprints: REPRINTS_USUALLY,
    pointBudget: null,
    filter: "ec",
  }),
  variant({
    key: "pacific",
    short: "PAC",
    label: "Pacific",
    manaBurn: true,
    fallenEmpires: true,
    promos1994: true,
    limits: { "Time Vault": 1, "Plague Rats": "unlimited" },
    pricePolicy: "reprints",
    reprints: REPRINTS_USUALLY,
    pointBudget: null,
    filter: null,
  }),
  variant({
    key: "boreal",
    short: "BOR",
    label: "Boreal",
    manaBurn: true,
    fallenEmpires: true,
    promos1994: true,
    pricePolicy: "reprints",
    reprints: REPRINTS_USUALLY,
    pointBudget: null,
    filter: null,
  }),
];

/** The cards the chart gives a row of their own (their limit differs between variants). */
export const LIMIT_CARDS: readonly string[] = ["Mishra's Workshop", "Recall", "Strip Mine", "Time Vault", "Plague Rats"];

const atlantic = VARIANTS.find((r) => r.key === "atlantic")!;

/** X-points: Atlantic rules, plus a 10-point budget over the pointed cards (lib/xpoints.ts). */
export const X_POINTS: Ruleset = { ...atlantic, key: "xpoint", short: "X-pts", label: "X-points", pointBudget: 10, filter: "xpoint" };

/** Every rule set: the five variants, then X-points. */
export const RULESETS: readonly Ruleset[] = [...VARIANTS, X_POINTS];

export const rulesetOf = (key: string | null | undefined): Ruleset | undefined => RULESETS.find((r) => r.key === key);

/**
 * The rule set behind a lib/filters.ts RULES_FILTER_OPTIONS key (the filter bar's "rules", events.ruleset): xpoint, ec, atlantic
 * and swedish are one of these; "other" and none are not (null).
 */
export function rulesetForFilter(filterKey: string | null | undefined): Ruleset | null {
  return (filterKey && RULESETS.find((r) => r.filter === filterKey)) || null;
}

/**
 * When the filter bar's rule set asks for printings the list prices do not use (Swedish: 93/94 printings only), what
 * to say next to them; null otherwise. Meta, archetype and budget prices are each card's cheapest old-frame
 * printing (lib/queries/sql.ts priceCols); only a deck's own page prices the rule set's printings (RulesPanel).
 */
export function priceMismatchNote(filterKey: string | null | undefined): string | null {
  const rs = rulesetForFilter(filterKey);
  return rs?.pricePolicy === "originals"
    ? `Not ${rs.label} prices: these use each card's cheapest old-frame printing, which ${rs.label} rules do not allow (93/94 printings only). A deck's own page shows its ${rs.label} price.`
    : null;
}

const RESTRICTED = new Set(GLOBAL_RESTRICTED);
const ANTE = new Set(ANTE_CARDS);
const PROMOS = new Set(PROMOS_1994);

/**
 * Copies of `name` a deck may play under `rs` (main deck and sideboard together): ante cards are banned, basic lands
 * unlimited, the chart's per-card rows as given, the global restricted list one, anything else four. A 1994 promo is
 * "banned" where the variant does not allow them; Fallen Empires and the card pool need the printings (poolStatus).
 */
export function cardLimit(rs: Ruleset, name: string): Limit {
  if (ANTE.has(name)) return "banned";
  if (PROMOS.has(name) && !rs.promos1994) return "banned";
  if (isBasicName(name)) return "unlimited";
  if (name in rs.limits) return rs.limits[name];
  if (RESTRICTED.has(name)) return 1;
  return 4;
}

/**
 * Whether a card belongs to the variant's 93/94 pool, from the set codes of its printings: "in"; "fallen-empires" or
 * "promo" (a 93/94 card the variant leaves out); "out" (printed later only); "unknown" without printings (a name no
 * card matched), which checks leave alone.
 */
export function poolStatus(rs: Ruleset, name: string, sets: readonly string[] | null | undefined): "in" | "out" | "fallen-empires" | "promo" | "unknown" {
  if (PROMOS.has(name)) return rs.promos1994 ? "in" : "promo";
  if (!sets?.length) return "unknown";
  if (sets.some((s) => s !== FALLEN_EMPIRES && POOL_SETS.includes(s))) return "in";
  if (sets.includes(FALLEN_EMPIRES)) return rs.fallenEmpires ? "in" : "fallen-empires";
  return "out";
}

/** poolStatus as a yes/no ("unknown" counts as in: nothing to say against it). */
export const inPool = (rs: Ruleset, name: string, sets: readonly string[] | null | undefined) => ["in", "unknown"].includes(poolStatus(rs, name, sets));

/**
 * The printings a deck's cards may be under the variant's usual policy, as Scryfall set codes: Swedish the 93/94 sets
 * plus Summer Magic; the others null, meaning any original-frame printing with the original art (Scryfall's Old
 * School legality per printing, the site's usual prices), Collectors' Edition as the reader chooses.
 */
export function setsAllowed(rs: Ruleset): readonly string[] | null {
  return rs.pricePolicy === "originals" ? [...ORIGINAL_SETS, SUMMER_MAGIC] : null;
}

export const pricePolicy = (rs: Ruleset): PricePolicy => rs.pricePolicy;

/** A card's three prices (EUR, Cardmarket; lib/queries/rulesets.ts): 93/94 printings, reprints without and with CE/IE. */
export interface PolicyPrices {
  originals: number | null;
  reprints: number | null;
  reprints_ce: number | null;
}

/** One copy's price under a policy; `ce`: Collectors' and International Edition count as reprints (the reader's choice). */
export function policyPrice(p: PolicyPrices | undefined, policy: PricePolicy, ce: boolean): number | null {
  if (!p) return null;
  if (policy === "originals") return p.originals;
  return (ce ? p.reprints_ce : null) ?? p.reprints;
}

/** A list's price under a policy: Σ copies × one copy's price, and how many card rows have none (counted as 0). */
export function policyTotal(cards: { qty: number; prices: PolicyPrices | undefined }[], policy: PricePolicy, ce: boolean): { total: number; missing: number } {
  let total = 0;
  let missing = 0;
  for (const c of cards) {
    const p = policyPrice(c.prices, policy, ce);
    if (p === null) missing++;
    else total += p * c.qty;
  }
  return { total, missing };
}

/** Collectors' and International Edition in a price label: "incl. CE/IE" / "excl. CE/IE" (the header's CE/IE select). */
export const ceWords = (ce: boolean) => (ce ? "incl. CE/IE" : "excl. CE/IE");

/**
 * The printing policy an Old School total is priced at, in the words every page uses (one helper, so the archetype,
 * deck, card and builder pages name the same total the same way):
 *
 *   priceLabel("reprints", true)    // "cheapest printing incl. CE/IE"
 *   priceLabel("reprints", false)   // "cheapest printing excl. CE/IE"
 *   priceLabel("originals", true)   // "93/94 printings (Swedish rules)"
 *
 * `ce` is the header's choice; Swedish ignores it (CE/IE are not 93/94 printings).
 */
export function priceLabel(policy: PricePolicy, ce: boolean): string {
  return policy === "originals" ? "93/94 printings (Swedish rules)" : `cheapest printing ${ceWords(ce)}`;
}

/** The label of a rule set's price: priceLabel of its policy. */
export const rulesetPriceLabel = (rs: Ruleset, ce: boolean) => priceLabel(rs.pricePolicy, ce);

// --- a deck under a rule set ---------------------------------------------------------------------

export const MAIN_MIN = 60;
export const SIDE_MAX = 15;

export interface DeckCard {
  name: string;
  qty: number;
  board: "main" | "side";
  sets?: readonly string[] | null; // set codes of the card's printings; null/undefined: unknown (no pool check)
}

export type IssueKind = "main-size" | "side-size" | "banned" | "copies" | "pool" | "fallen-empires" | "promo" | "points";

export interface RulesIssue {
  kind: IssueKind;
  card: string | null;
  text: string; // short, reads after the rule set's name: "2 Strip Mine (1 allowed)"
}

/**
 * What keeps a list from being legal under `rs`: fewer than 60 main-deck cards, more than 15 in the sideboard; per
 * card (copies over both boards): banned (ante, or a promo the variant leaves out), more copies than its limit, a
 * Fallen Empires card where they are not allowed, a card outside the 93/94 pool; and, for X-points, more points than
 * the budget (`points`: the points list by card name). In list order of the first issue per card; size issues first.
 */
export function deckIssues(rs: Ruleset, cards: readonly DeckCard[], points?: ReadonlyMap<string, number> | null): RulesIssue[] {
  const out: RulesIssue[] = [];
  const main = cards.reduce((a, c) => a + (c.board === "main" ? c.qty : 0), 0);
  const side = cards.reduce((a, c) => a + (c.board === "side" ? c.qty : 0), 0);
  if (cards.length && main < MAIN_MIN) out.push({ kind: "main-size", card: null, text: `${main} main-deck cards (${MAIN_MIN} at least)` });
  if (side > SIDE_MAX) out.push({ kind: "side-size", card: null, text: `${side} sideboard cards (${SIDE_MAX} at most)` });
  const byName = new Map<string, { qty: number; sets: readonly string[] | null | undefined }>();
  for (const c of cards) {
    if (!c.qty) continue;
    const had = byName.get(c.name);
    byName.set(c.name, { qty: (had?.qty ?? 0) + c.qty, sets: had?.sets ?? c.sets });
  }
  let spent = 0;
  for (const [name, { qty, sets }] of byName) {
    spent += (points?.get(name) ?? 0) * qty;
    if (ANTE.has(name)) {
      out.push({ kind: "banned", card: name, text: `${name} banned (ante)` });
      continue;
    }
    const pool = poolStatus(rs, name, sets);
    if (pool === "fallen-empires") {
      out.push({ kind: "fallen-empires", card: name, text: `${name}: Fallen Empires card` });
      continue;
    }
    if (pool === "promo") {
      out.push({ kind: "promo", card: name, text: `${name}: 1994 promo` });
      continue;
    }
    if (pool === "out") {
      out.push({ kind: "pool", card: name, text: `${name}: not in the 93/94 card pool` });
      continue;
    }
    const limit = cardLimit(rs, name);
    if (typeof limit === "number" && qty > limit) out.push({ kind: "copies", card: name, text: `${qty} ${name} (${limit} allowed)` });
  }
  if (rs.pointBudget !== null && points && spent > rs.pointBudget) out.push({ kind: "points", card: null, text: `${spent} points (${rs.pointBudget} at most)` });
  return out;
}

/** The issues in one line, the first `max` of them and "N more": "2 Strip Mine (1 allowed), Hymn to Tourach: Fallen Empires card". */
export function issuesLine(issues: readonly RulesIssue[], max = 4): string {
  const shown = issues.slice(0, max).map((i) => i.text);
  if (issues.length > max) shown.push(`${issues.length - max} more`);
  return shown.join(", ");
}

// --- one card under every rule set ----------------------------------------------------------------

/** What a card's page says per rule set: its limit, or why it is not playable. */
export type CardStatus = Limit | "not in the pool" | "Fallen Empires" | "1994 promo";

export interface CardRuling {
  ruleset: Ruleset;
  status: CardStatus;
  points: number | null; // X-points only, when the card has points
}

/** The card under each rule set (RULESETS order); `points`: its X-points cost, when it has one. */
export function cardRulings(name: string, sets: readonly string[] | null | undefined, points: number | null): CardRuling[] {
  return RULESETS.map((rs) => {
    const limit = cardLimit(rs, name);
    const pool = poolStatus(rs, name, sets);
    const status: CardStatus =
      limit === "banned" ? "banned" : pool === "out" ? "not in the pool" : pool === "fallen-empires" ? "Fallen Empires" : pool === "promo" ? "1994 promo" : limit;
    return { ruleset: rs, status, points: rs.pointBudget !== null && points ? points : null };
  });
}

/** A status in words for a table cell: "4", "1 (restricted)", "banned", "no limit", "not in the pool". */
export function statusLabel(s: CardStatus): string {
  if (s === "unlimited") return "no limit";
  if (s === 1) return "1 (restricted)";
  if (typeof s === "number") return String(s);
  if (s === "Fallen Empires" || s === "1994 promo") return `not allowed (${s})`;
  return s;
}

/** Whether a status lets the card in at all. */
export const playable = (s: CardStatus) => typeof s === "number" || s === "unlimited";

/**
 * A card page's legality headline in Old School, from its rulings under every rule set (cardRulings): one answer when
 * they agree, else a pointer to the Rule sets table. Why: Scryfall's single "Old School" legality is one variant's
 * (Time Vault restricted, Strip Mine legal) and contradicted the table under it.
 *
 *   cardHeadline(cardRulings("Black Lotus", ["lea"], 4))   // { text: "Restricted under all rule sets", tone: "restricted" }
 *   cardHeadline(cardRulings("Strip Mine", ["atq"], null)) // { text: "Differs by rule set: see below", tone: "differs" }
 */
export function cardHeadline(rulings: readonly CardRuling[]): { text: string; tone: "legal" | "restricted" | "banned" | "differs" } {
  const kind = (s: CardStatus) => (s === 1 ? "restricted" : playable(s) ? `legal:${s}` : s === "banned" ? "banned" : "out");
  const kinds = new Set(rulings.map((r) => kind(r.status)));
  if (kinds.size !== 1) return { text: "Differs by rule set: see below", tone: "differs" };
  const [k] = kinds;
  if (k === "restricted") return { text: "Restricted under all rule sets", tone: "restricted" };
  if (k === "banned") return { text: "Banned under all rule sets", tone: "banned" };
  if (k === "out") return { text: "Not legal under any rule set", tone: "banned" };
  return { text: "Legal under all rule sets", tone: "legal" };
}
