// "How it plays": short hand-written notes for the most played Premodern archetypes, for players new
// to the format (the archetype page and the Start here guide). Keyed by the archetype's slug
// (lib/slug.ts), Premodern only (guideFor: Old School uses the same words for other decks).
// Written from each archetype's key cards in the 2026 data; an archetype without a note shows none.
// To add or correct one, edit it here: the site picks it up on the next deploy.
import type { GameFormat } from "./formats";

export type Difficulty = "easy" | "medium" | "hard";

export interface ArchetypeGuide {
  plan: string; // what the deck does, in a sentence or two
  wins: string; // how it usually wins
  difficulty: Difficulty;
  watch: string; // what gives it trouble
}

export const DIFFICULTY: Record<Difficulty, string> = {
  easy: "Easy to pick up",
  medium: "Takes some practice",
  hard: "Hard to play well",
};

export const GUIDES: Record<string, ArchetypeGuide> = {
  burn: {
    plan: "Red aggro: cheap creatures and burn spells (Lightning Bolt, Fireblast, Incinerate) aimed at the opponent rather than their creatures.",
    wins: "Deals 20 damage in the first five or six turns; Cursed Scroll and Sulfuric Vortex finish a game that drags on.",
    difficulty: "easy",
    watch: "Life gain, Circle of Protection: Red, Hydroblast and Blue Elemental Blast.",
  },
  goblins: {
    plan: "Goblin tribal aggro: Goblin Lackey and Goblin Warchief get creatures out fast, Goblin Matron and Goblin Ringleader refill the hand, Rishadan Port and Wasteland slow the opponent's mana.",
    wins: "A wide board of goblins pumped by Goblin Piledriver, with Siege-Gang Commander and Goblin Sharpshooter to finish.",
    difficulty: "medium",
    watch: "Sweepers like Pyroclasm, Engineered Plague and Powder Keg.",
  },
  stiflenought: {
    plan: "Blue tempo around Phyrexian Dreadnought, a 12/12 for one mana whose sacrifice cost is countered with Stifle, backed by free and cheap counterspells (Daze, Foil, Thwart) and card selection.",
    wins: "One huge Dreadnought protected by counterspells for two or three attacks.",
    difficulty: "hard",
    watch: "Pyroblast and Red Elemental Blast, and decks that go wide or remove the Dreadnought at instant speed.",
  },
  enchantress: {
    plan: "Green-white enchantments: Argothian Enchantress and Enchantress's Presence draw a card for each enchantment played, Serra's Sanctum makes a lot of mana, and Solitary Confinement locks out creature and burn damage.",
    wins: "Locks the board, then wins with Opalescence, Parallax Wave or a Replenish of its enchantments.",
    difficulty: "hard",
    watch: "Enchantment removal (Tranquil Domain, Aura of Silence) and fast decks that win before the lock is ready.",
  },
  "mono-black": {
    plan: "Black disruption: discard (Duress, Cabal Therapy), cheap removal (Smother, Diabolic Edict) and Dark Ritual to land threats like Hypnotic Specter early.",
    wins: "Strips the opponent's hand, then beats down with Nantuko Shade, Hypnotic Specter or Mishra's Factory.",
    difficulty: "medium",
    watch: "Light of Day and Circle of Protection: Black, and decks that topdeck threats faster than it can answer them.",
  },
  "parallax-replenish": {
    plan: "Blue-white combo: discards Parallax Wave and Opalescence with Attunement or Frantic Search, then Replenish puts them all onto the battlefield at once.",
    wins: "Parallax Wave and Opalescence together remove the opponent's board, often in one turn.",
    difficulty: "hard",
    watch: "Graveyard hate (Tormod's Crypt) and enchantment removal; counterspells for Replenish.",
  },
  landstill: {
    plan: "Blue-white control: Standstill, counterspells and Wrath of God stop the opponent's plan while Fact or Fiction draws cards.",
    wins: "Creature lands (Mishra's Factory, Faerie Conclave) that dodge sorcery-speed removal, and Decree of Justice.",
    difficulty: "hard",
    watch: "Fast aggro with burn, and discard before the counterspells are up.",
  },
  terrageddon: {
    plan: "Green-white midrange: Wasteland and Armageddon destroy lands, which grows Terravore; Sylvan Library and Mox Diamond keep it ahead.",
    wins: "A huge Terravore or Treetop Village on a board where the opponent has no lands.",
    difficulty: "medium",
    watch: "Counterspells for Armageddon, Swords to Plowshares on Terravore.",
  },
  "full-english-breakfast": {
    plan: "A four-colour Survival of the Fittest toolbox: discards creatures to find the right one each turn, with Squee, Goblin Nabob coming back to fuel it.",
    wins: "A creature combo assembled with Survival (Volrath's Shapeshifter with Phyrexian Devourer and Triskelion) or simply the best creature for each turn.",
    difficulty: "hard",
    watch: "Graveyard hate, enchantment removal for Survival, and Wasteland on its mana.",
  },
  elves: {
    plan: "Green creature combo: mana elves and Gaea's Cradle make lots of mana, Wirewood Symbiote and Quirion Ranger reuse it, Deranged Hermit and Survival of the Fittest find the right creature.",
    wins: "An overwhelming board of elves and squirrels, or a Masticore, a few turns in.",
    difficulty: "medium",
    watch: "Creature sweepers (Pyroclasm, Engineered Plague naming Elf).",
  },
  "the-rock": {
    plan: "Black-green midrange: discard and removal, value creatures (Wall of Blossoms, Ravenous Baloth, Krosan Tusker) and Pernicious Deed to reset the board.",
    wins: "Outgrinds the opponent, often with Recurring Nightmare bringing back its best creature.",
    difficulty: "medium",
    watch: "Fast combo and control decks with card advantage of their own.",
  },
  stasis: {
    plan: "Blue prison: Stasis stops every player's permanents untapping while Black Vise deals damage; counterspells protect the lock and Forsaken City or bouncing Stasis frees its own mana.",
    wins: "Black Vise and the opponent's own inability to play anything, slowly. Some players find the lock unfun to play against.",
    difficulty: "hard",
    watch: "Fast starts before Stasis lands, enchantment removal, Red Elemental Blast and Pyroblast.",
  },
  psychatog: {
    plan: "Blue-black control: counterspells, discard and card drawing (Gush, Accumulated Knowledge) keep the opponent off balance.",
    wins: "Psychatog, which grows by discarding cards and removing them from the graveyard, often lethal in one or two attacks.",
    difficulty: "hard",
    watch: "Graveyard hate (Tormod's Crypt) and Pyroblast or Red Elemental Blast.",
  },
  zoo: {
    plan: "Red-green aggro: efficient creatures (Jackal Pup, Call of the Herd), burn that clears the way, and Rancor.",
    wins: "Fast damage from creatures, finished with burn.",
    difficulty: "easy",
    watch: "Sweepers and life gain.",
  },
  "gro-a-tog": {
    plan: "Multicolour blue tempo: Quirion Dryad grows with every non-green spell, Psychatog finishes, Gush and cantrips keep cards flowing, City of Brass for every colour.",
    wins: "A big Quirion Dryad or Psychatog behind counterspells; some lists add Armageddon.",
    difficulty: "hard",
    watch: "Wasteland on its multicolour lands, and Red Elemental Blast and Pyroblast.",
  },
  "bw-control": {
    plan: "White-black control: removal (Vindicate, Swords to Plowshares), discard (Duress, Gerrard's Verdict) and Wrath of God, with card drawing from Skeletal Scrying.",
    wins: "Exalted Angel, Eternal Dragon or Decree of Justice once the opponent runs out of threats.",
    difficulty: "medium",
    watch: "Counterspells and threats that dodge sorcery-speed removal.",
  },
  reanimator: {
    plan: "Black combo: puts a huge creature in the graveyard (Careful Study, Putrid Imp) and returns it with Reanimate, Exhume or Animate Dead on turn one or two.",
    wins: "Akroma, Angel of Wrath or Phantom Nishoba attacking long before the opponent can answer.",
    difficulty: "medium",
    watch: "Graveyard hate (Tormod's Crypt, Phyrexian Furnace) and Swords to Plowshares.",
  },
  madness: {
    plan: "Blue-green tempo: Wild Mongrel discards madness and flashback cards (Basking Rootwalla, Arrogant Wurm, Deep Analysis, Roar of the Wurm) for value, Wonder gives its creatures flying.",
    wins: "Early creatures played for free or cheap, then flying attacks with Wonder in the graveyard.",
    difficulty: "medium",
    watch: "Graveyard hate and sweepers.",
  },
};

/** The archetype types (archetypes.macro) in words, for newcomers. */
export const TYPES: { key: string; title: string; text: string }[] = [
  { key: "aggro", title: "Aggro", text: "Cheap creatures and spells that attack from turn one and try to win before the opponent's plan matters." },
  { key: "tempo", title: "Tempo", text: "A few efficient threats protected by cheap interaction (counterspells, bounce): wins by staying a step ahead rather than by card advantage." },
  { key: "midrange", title: "Midrange", text: "Strong creatures and removal that trade well with everything: slower than aggro, more threats than control." },
  { key: "control", title: "Control", text: "Answers first (counterspells, removal, sweepers, card drawing), and a few finishers once the opponent runs out of threats." },
  { key: "combo", title: "Combo", text: "Puts two or more cards together for a win or a lock that does not depend on attacking in the usual way." },
  { key: "other", title: "Other", text: "Decks the classification leaves out of the five types, the catch-all Rogue among them." },
];

/** The note for an archetype of a format, if any (only Premodern has notes so far). */
export function guideFor(format: GameFormat, slug: string): ArchetypeGuide | null {
  return format === "premodern" ? (GUIDES[slug] ?? null) : null;
}
