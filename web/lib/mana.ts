// Mana in a deck list, for the deck builder's Mana check (app/build): which colours each card can
// make, how many sources of each colour a list has, the colours its spells ask for, and its curve.
// Pure; unit-tested in lib/__tests__/mana.test.ts.
//
// How a card's colours are found. The cards table has no rules text and no "produced mana" field
// (name, mana cost, mana value, type line, colours only), so:
//   1. A land with basic land types makes those colours: "Basic Land — Mountain" makes R, and so
//      would a typed dual ("Land — Mountain Forest"). Lairs ("Land — Lair") are in the table below.
//   2. Every other land, and the mana creatures and artifacts the two formats play, come from the
//      hand-kept table PRODUCES below (the lands played in 8+ lists of either format, checked by hand
//      against their rules text). A fetch land counts for both colours it can fetch, as most
//      deck-building guides count it; a land that makes any colour counts for all five.
//   3. Anything else makes no coloured mana as far as this check knows. Lands the table does not
//      know are listed apart ("not counted"), so the count never pretends to be complete.
// Rituals (Dark Ritual) and cost reducers are not sources: they need mana to make mana.

export const COLOURS = ["W", "U", "B", "R", "G"] as const;
export type Colour = (typeof COLOURS)[number];

/** Colours a card makes: letters, "C" for colourless only, "WUBRG" for any colour. */
const ANY = "WUBRG";
const PRODUCES: Record<string, string> = {
  // Any colour
  "City of Brass": ANY,
  "Gemstone Mine": ANY,
  "Undiscovered Paradise": ANY,
  "Reflecting Pool": ANY, // what the deck's other lands make; counted as any
  "Grand Coliseum": ANY,
  "Lotus Vale": ANY,
  "Forsaken City": ANY,
  "Tarnished Citadel": ANY,
  "Thran Quarry": ANY,
  "Shimmering Grotto": ANY,
  "Rainbow Vale": ANY,
  "Mox Diamond": ANY,
  "Lotus Petal": ANY,
  "Black Lotus": ANY,
  "Birds of Paradise": ANY,
  "Utopia Tree": ANY,
  "Wild Cantor": ANY,
  // Fetch lands (Onslaught): either colour
  "Wooded Foothills": "RG",
  "Windswept Heath": "GW",
  "Flooded Strand": "WU",
  "Bloodstained Mire": "BR",
  "Polluted Delta": "UB",
  // Pain lands
  "Adarkar Wastes": "WU",
  "Underground River": "UB",
  "Sulfurous Springs": "BR",
  "Karplusan Forest": "RG",
  Brushland: "GW",
  "Caves of Koilos": "WB",
  "Llanowar Wastes": "BG",
  "Shivan Reef": "UR",
  "Battlefield Forge": "RW",
  "Yavimaya Coast": "GU",
  // Invasion tap lands, filter lands, Tainted lands, other two-colour lands
  "Coastal Tower": "WU",
  "Salt Marsh": "UB",
  "Urborg Volcano": "BR",
  "Shivan Oasis": "RG",
  "Elfhame Palace": "GW",
  "Skycloud Expanse": "WU",
  "Darkwater Catacombs": "UB",
  "Shadowblood Ridge": "BR",
  "Mossfire Valley": "RG",
  "Sungrass Prairie": "GW",
  "Tainted Field": "WB",
  "Tainted Wood": "BG",
  "Tainted Peak": "BR",
  "Tainted Isle": "UB",
  "Salt Flats": "WB",
  "Pine Barrens": "BG",
  "Skyshroud Forest": "GU",
  Scabland: "RW",
  "Rocky Tar Pit": "BR",
  "Tinder Farm": "GW",
  "Ancient Spring": "U",
  // Lairs (Invasion): three colours
  "Treva's Ruins": "GWU",
  "Rith's Grove": "RGW",
  "Crosis's Catacombs": "UBR",
  "Darigaaz's Caldera": "BRG",
  "Dromar's Cavern": "WUB",
  // One-colour lands
  "Treetop Village": "G",
  "Faerie Conclave": "U",
  "Spawning Pool": "B",
  "Ghitu Encampment": "R",
  "Forbidding Watchtower": "W",
  "Barbarian Ring": "R",
  "Cephalid Coliseum": "U",
  "Nantuko Monastery": "G",
  "Cabal Pit": "B",
  "Centaur Garden": "G",
  "Secluded Steppe": "W",
  "Lonely Sandbar": "U",
  "Barren Moor": "B",
  "Forgotten Cave": "R",
  "Tranquil Thicket": "G",
  "Drifting Meadow": "W",
  "Remote Isle": "U",
  "Polluted Mire": "B",
  "Smoldering Crater": "R",
  "Slippery Karst": "G",
  "Saprazzan Skerry": "U",
  "Peat Bog": "B",
  "Sandstone Needle": "R",
  "Hickory Woodlot": "G",
  "Kjeldoran Outpost": "W",
  "Geothermal Crevice": "R",
  "Svyelunite Temple": "U",
  "Havenwood Battleground": "G",
  "Ruins of Trokair": "W",
  "Dwarven Ruins": "R",
  "Ebon Stronghold": "B",
  "Unholy Grotto": "B",
  "Lake of the Dead": "B",
  "Teferi's Isle": "U",
  "Serra's Sanctum": "W",
  "Gaea's Cradle": "G",
  "Cabal Coffers": "B",
  Pendelhaven: "G",
  Hammerheim: "R",
  Urborg: "B",
  Tolaria: "U",
  "Tolarian Academy": "U",
  Karakas: "W",
  // Colourless lands (mana, but no colour)
  Wasteland: "C",
  "Strip Mine": "C",
  "Mishra's Factory": "C",
  "Rishadan Port": "C",
  "Dust Bowl": "C",
  "Ancient Tomb": "C",
  "City of Traitors": "C",
  "Crystal Vein": "C",
  "Kor Haven": "C",
  "Volrath's Stronghold": "C",
  "Phyrexian Tower": "C",
  Quicksand: "C",
  "Temple of the False God": "C",
  "Riftstone Portal": "C",
  "Archaeological Dig": "C",
  "High Market": "C",
  "Blasted Landscape": "C",
  "Starlit Sanctum": "C",
  "Thawing Glaciers": "C",
  "Library of Alexandria": "C",
  "Mishra's Workshop": "C",
  "Urza's Mine": "C",
  "Urza's Tower": "C",
  "Urza's Power Plant": "C",
  Desert: "C",
  "Seafloor Debris": "C",
  // Lands that make no mana
  "Maze of Ith": "",
  "Bazaar of Baghdad": "",
  "Diamond Valley": "",
  "Island of Wak-Wak": "",
  "The Tabernacle at Pendrell Vale": "",
  // Mana creatures and artifacts
  "Llanowar Elves": "G",
  "Fyndhorn Elves": "G",
  "Priest of Titania": "G",
  "Elvish Mystic": "G",
  "Elves of Deep Shadow": "B",
  "Quirion Elves": "G",
  "Mox Pearl": "W",
  "Mox Sapphire": "U",
  "Mox Jet": "B",
  "Mox Ruby": "R",
  "Mox Emerald": "G",
  "Sol Ring": "C",
  "Mana Vault": "C",
  "Grim Monolith": "C",
  "Mind Stone": "C",
  "Worn Powerstone": "C",
  "Thran Dynamo": "C",
};

const LAND_TYPES: [RegExp, Colour][] = [
  [/\bPlains\b/, "W"],
  [/\bIsland\b/, "U"],
  [/\bSwamp\b/, "B"],
  [/\bMountain\b/, "R"],
  [/\bForest\b/, "G"],
];

export interface ManaCard {
  name: string;
  type_line: string | null;
}

export const isLand = (c: { type_line: string | null }) => /\bLand\b/.test(c.type_line ?? "");

/**
 * What a card makes: coloured letters (WUBRG order), "C" for colourless only, "" for no mana, or
 * null when the card is a land this check knows nothing about (shown as "not counted").
 */
export function produces(c: ManaCard): string | null {
  // Only the land half of a type line counts ("Land — Mountain Forest"; "Artifact Land" too).
  const sub = /—(.*)$/.exec(c.type_line ?? "")?.[1] ?? "";
  const typed = isLand(c) ? LAND_TYPES.filter(([re]) => re.test(sub)).map(([, col]) => col) : [];
  if (typed.length) return COLOURS.filter((x) => typed.includes(x)).join("");
  const known = PRODUCES[c.name];
  if (known !== undefined) return known === "C" || known === "" ? known : COLOURS.filter((x) => known.includes(x)).join("");
  return isLand(c) ? null : "";
}

/** Copies of cards per colour they make (a source of two colours counts for each), with the lands nobody told this check about. */
export function sources(cards: (ManaCard & { qty: number })[]): { by: Record<Colour, number>; unknown: string[] } {
  const by = { W: 0, U: 0, B: 0, R: 0, G: 0 } as Record<Colour, number>;
  const unknown: string[] = [];
  for (const c of cards) {
    const p = produces(c);
    if (p === null) {
      if (!unknown.includes(c.name)) unknown.push(c.name);
      continue;
    }
    for (const col of COLOURS) if (p.includes(col)) by[col] += c.qty;
  }
  return { by, unknown };
}

/** Coloured symbols in a mana cost per colour: "{1}{R}{R}" → { R: 2 }; a hybrid symbol counts for each of its colours. */
export function pips(cost: string | null | undefined): Partial<Record<Colour, number>> {
  const out: Partial<Record<Colour, number>> = {};
  for (const m of (cost ?? "").matchAll(/\{([^}]+)\}/g)) for (const col of COLOURS) if (m[1].split("/").includes(col)) out[col] = (out[col] ?? 0) + 1;
  return out;
}

export interface ColourNeed {
  colour: Colour;
  cards: number; // copies of non-land cards with this colour in their cost
  most: number; // the most symbols of it in one card's cost ("RR" = 2)
}

/** The colours a deck's spells ask for: non-land cards with the colour in their mana cost. */
export function needs(cards: { type_line: string | null; mana_cost: string | null; qty: number }[]): ColourNeed[] {
  const out = new Map<Colour, ColourNeed>();
  for (const c of cards) {
    if (isLand(c)) continue;
    for (const [col, n] of Object.entries(pips(c.mana_cost)) as [Colour, number][]) {
      const e = out.get(col) ?? { colour: col, cards: 0, most: 0 };
      e.cards += c.qty;
      e.most = Math.max(e.most, n);
      out.set(col, e);
    }
  }
  return COLOURS.map((c) => out.get(c)).filter((x): x is ColourNeed => !!x);
}

export const CURVE_LABELS = ["≤1", "2", "3", "4", "5", "6+"];

/** Non-land copies by mana value: ≤1, 2, 3, 4, 5, 6+ (as the deck page's curve). */
export function curve(cards: { type_line: string | null; cmc: number | null; qty: number }[]): number[] {
  const out = [0, 0, 0, 0, 0, 0];
  for (const c of cards) {
    if (isLand(c) || c.cmc === null) continue;
    out[Math.min(5, Math.max(0, Math.round(c.cmc) - 1))] += c.qty;
  }
  return out;
}
