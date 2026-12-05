"""Build a fast, deterministic, compact SQLite serving fixture for summary-parity.test.ts.

Usage:
    python -m scraper.tests.parity_fixture <out_dir>

Creates a temporary scraper SQLite store covering Premodern and Old School (all platforms,
sources, twin/duplicate/replaced events, match records, pairings, hosers, raw cards, printings,
EUR/USD/CE prices, X-points lists and totals), then runs `metasql.sync()` to produce
`<out_dir>/premodern.sqlite` and `<out_dir>/oldschool.sqlite` in under a second.
"""
import argparse
import os
import sqlite3
from pathlib import Path

from scraper import db, metasql, oldschool, oslists
from scraper.util import norm_card

# (key, name, mana_cost, cmc, type_line, colors, premodern, oldschool, reserved, orig_set, orig_name, extra_sets)
CARDS = [
    # Basic lands (5)
    ("plains", "Plains", "", 0.0, "Basic Land — Plains", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed", "7ed"]),
    ("island", "Island", "", 0.0, "Basic Land — Island", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed", "7ed"]),
    ("swamp", "Swamp", "", 0.0, "Basic Land — Swamp", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed", "7ed"]),
    ("mountain", "Mountain", "", 0.0, "Basic Land — Mountain", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed", "7ed"]),
    ("forest", "Forest", "", 0.0, "Basic Land — Forest", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed", "7ed"]),
    # Non-basic lands (11)
    ("wasteland", "Wasteland", "", 0.0, "Land", "", "legal", "not_legal", 0, "tmp", "Tempest", ["tpr"]),
    ("strip-mine", "Strip Mine", "", 0.0, "Land", "", "banned", "restricted", 0, "atq", "Antiquities", ["4ed"]),
    ("mishras-factory", "Mishra's Factory", "", 0.0, "Land", "", "legal", "legal", 0, "atq", "Antiquities", ["4ed"]),
    ("city-of-brass", "City of Brass", "", 0.0, "Land", "", "legal", "legal", 0, "arn", "Arabian Nights", ["5ed", "7ed"]),
    ("polluted-delta", "Polluted Delta", "", 0.0, "Land", "", "legal", "not_legal", 0, "ons", "Onslaught", []),
    ("flooded-strand", "Flooded Strand", "", 0.0, "Land", "", "legal", "not_legal", 0, "ons", "Onslaught", []),
    ("rishadan-port", "Rishadan Port", "", 0.0, "Land", "", "legal", "not_legal", 0, "mmq", "Mercadian Masques", []),
    ("serras-sanctum", "Serra's Sanctum", "", 0.0, "Legendary Land", "", "legal", "not_legal", 1, "usg", "Urza's Saga", []),
    ("gaeas-cradle", "Gaea's Cradle", "", 0.0, "Legendary Land", "", "legal", "not_legal", 1, "usg", "Urza's Saga", []),
    ("volcanic-island", "Volcanic Island", "", 0.0, "Land — Island Mountain", "", "not_legal", "legal", 1, "leb", "Limited Edition Beta", ["2ed", "ced", "3ed"]),
    ("library-of-alexandria", "Library of Alexandria", "", 0.0, "Land", "", "not_legal", "restricted", 1, "arn", "Arabian Nights", []),
    # Colorless artifacts (10)
    ("mox-diamond", "Mox Diamond", "{0}", 0.0, "Artifact", "", "legal", "not_legal", 1, "sth", "Stronghold", []),
    ("powder-keg", "Powder Keg", "{2}", 2.0, "Artifact", "", "legal", "not_legal", 1, "uds", "Urza's Destiny", []),
    ("tormods-crypt", "Tormod's Crypt", "{0}", 0.0, "Artifact", "", "legal", "legal", 0, "drk", "The Dark", ["chr", "tsb"]),
    ("phyrexian-furnace", "Phyrexian Furnace", "{1}", 1.0, "Artifact", "", "legal", "not_legal", 0, "wth", "Weatherlight", []),
    ("cursed-scroll", "Cursed Scroll", "{1}", 1.0, "Artifact", "", "legal", "not_legal", 1, "tmp", "Tempest", []),
    ("tsabos-web", "Tsabo's Web", "{2}", 2.0, "Artifact", "", "legal", "not_legal", 0, "inv", "Invasion", []),
    ("black-lotus", "Black Lotus", "{0}", 0.0, "Artifact", "", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("mox-sapphire", "Mox Sapphire", "{0}", 0.0, "Artifact", "", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("mox-jet", "Mox Jet", "{0}", 0.0, "Artifact", "", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("sol-ring", "Sol Ring", "{1}", 1.0, "Artifact", "", "not_legal", "restricted", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced", "3ed"]),
    ("chaos-orb", "Chaos Orb", "{2}", 2.0, "Artifact", "", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("fellwar-stone", "Fellwar Stone", "{2}", 2.0, "Artifact", "", "legal", "legal", 0, "drk", "The Dark", ["4ed", "5ed"]),
    ("jayemdae-tome", "Jayemdae Tome", "{4}", 4.0, "Artifact", "", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    # White (10)
    ("swords-to-plowshares", "Swords to Plowshares", "{W}", 1.0, "Instant", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "ice", "4ed"]),
    ("wrath-of-god", "Wrath of God", "{2}{W}{W}", 4.0, "Sorcery", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    ("disenchant", "Disenchant", "{1}{W}", 2.0, "Instant", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "ice", "tmp", "7ed"]),
    ("seal-of-cleansing", "Seal of Cleansing", "{1}{W}", 2.0, "Enchantment", "W", "legal", "not_legal", 0, "nem", "Nemesis", []),
    ("aura-of-silence", "Aura of Silence", "{1}{W}{W}", 3.0, "Enchantment", "W", "legal", "not_legal", 0, "wth", "Weatherlight", []),
    ("cop-red", "Circle of Protection: Red", "{1}{W}", 2.0, "Enchantment", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    ("cop-black", "Circle of Protection: Black", "{1}{W}", 2.0, "Enchantment", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    ("warmth", "Warmth", "{1}{W}", 2.0, "Enchantment", "W", "legal", "not_legal", 0, "tmp", "Tempest", ["6ed"]),
    ("armageddon", "Armageddon", "{3}{W}", 4.0, "Sorcery", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "6ed"]),
    ("balance", "Balance", "{1}{W}", 2.0, "Sorcery", "W", "banned", "restricted", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced", "4ed"]),
    ("serra-angel", "Serra Angel", "{3}{W}{W}", 5.0, "Creature — Angel", "W", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "sum", "4ed", "7ed"]),
    ("replenish", "Replenish", "{3}{W}", 4.0, "Sorcery", "W", "legal", "not_legal", 1, "uds", "Urza's Destiny", []),
    # Blue (12)
    ("counterspell", "Counterspell", "{U}{U}", 2.0, "Instant", "U", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "ice", "tmp", "7ed"]),
    ("brainstorm", "Brainstorm", "{U}", 1.0, "Instant", "U", "banned", "not_legal", 0, "ice", "Ice Age", ["mmq"]),
    ("opt", "Opt", "{U}", 1.0, "Instant", "U", "legal", "not_legal", 0, "inv", "Invasion", []),
    ("stifle", "Stifle", "{U}", 1.0, "Instant", "U", "legal", "not_legal", 0, "scg", "Scourge", []),
    ("hydroblast", "Hydroblast", "{U}", 1.0, "Instant", "U", "legal", "not_legal", 0, "ice", "Ice Age", ["5ed"]),
    ("blue-elemental-blast", "Blue Elemental Blast", "{U}", 1.0, "Instant", "U", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed"]),
    ("back-to-basics", "Back to Basics", "{2}{U}", 3.0, "Enchantment", "U", "legal", "not_legal", 0, "usg", "Urza's Saga", []),
    ("ancestral-recall", "Ancestral Recall", "{U}", 1.0, "Instant", "U", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("time-walk", "Time Walk", "{1}{U}", 2.0, "Sorcery", "U", "not_legal", "restricted", 1, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced"]),
    ("mana-drain", "Mana Drain", "{U}{U}", 2.0, "Instant", "U", "not_legal", "legal", 0, "leg", "Legends", []),
    ("control-magic", "Control Magic", "{2}{U}{U}", 4.0, "Enchantment — Aura", "U", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed"]),
    ("recall", "Recall", "{X}{X}{U}", 1.0, "Sorcery", "U", "legal", "restricted", 0, "leg", "Legends", ["chr", "5ed"]),
    # Black (11)
    ("dark-ritual", "Dark Ritual", "{B}", 1.0, "Instant", "B", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "ice", "tmp", "mmq"]),
    ("duress", "Duress", "{B}", 1.0, "Sorcery", "B", "legal", "not_legal", 0, "usg", "Urza's Saga", ["7ed"]),
    ("cabal-therapy", "Cabal Therapy", "{B}", 1.0, "Sorcery", "B", "legal", "not_legal", 0, "jud", "Judgment", []),
    ("hypnotic-specter", "Hypnotic Specter", "{1}{B}{B}", 3.0, "Creature — Specter", "B", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed"]),
    ("juzam-djinn", "Juzám Djinn", "{2}{B}{B}", 4.0, "Creature — Djinn", "B", "not_legal", "legal", 1, "arn", "Arabian Nights", []),
    ("sengir-vampire", "Sengir Vampire", "{3}{B}{B}", 5.0, "Creature — Vampire", "B", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed"]),
    ("engineered-plague", "Engineered Plague", "{2}{B}", 3.0, "Enchantment", "B", "legal", "not_legal", 0, "ulg", "Urza's Legacy", ["7ed"]),
    ("gloom", "Gloom", "{2}{B}", 3.0, "Enchantment", "B", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "5ed"]),
    ("perish", "Perish", "{2}{B}", 3.0, "Sorcery", "B", "legal", "not_legal", 0, "tmp", "Tempest", ["6ed"]),
    ("mind-twist", "Mind Twist", "{X}{B}", 1.0, "Sorcery", "B", "banned", "restricted", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed"]),
    ("demonic-tutor", "Demonic Tutor", "{1}{B}", 2.0, "Sorcery", "B", "not_legal", "restricted", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "ced", "3ed"]),
    # Red (11)
    ("lightning-bolt", "Lightning Bolt", "{R}", 1.0, "Instant", "R", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["leb", "2ed", "4ed"]),
    ("chain-lightning", "Chain Lightning", "{R}", 1.0, "Sorcery", "R", "not_legal", "legal", 0, "leg", "Legends", []),
    ("jackal-pup", "Jackal Pup", "{R}", 1.0, "Creature — Dog", "R", "legal", "not_legal", 0, "tmp", "Tempest", []),
    ("goblin-lackey", "Goblin Lackey", "{R}", 1.0, "Creature — Goblin", "R", "legal", "not_legal", 0, "usg", "Urza's Saga", []),
    ("pyroblast", "Pyroblast", "{R}", 1.0, "Instant", "R", "legal", "not_legal", 0, "ice", "Ice Age", ["5ed"]),
    ("red-elemental-blast", "Red Elemental Blast", "{R}", 1.0, "Instant", "R", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed"]),
    ("pyroclasm", "Pyroclasm", "{1}{R}", 2.0, "Sorcery", "R", "legal", "not_legal", 0, "ice", "Ice Age", ["7ed"]),
    ("boil", "Boil", "{3}{R}", 4.0, "Instant", "R", "legal", "not_legal", 0, "tmp", "Tempest", ["6ed"]),
    ("blood-moon", "Blood Moon", "{2}{R}", 3.0, "Enchantment", "R", "legal", "legal", 0, "drk", "The Dark", ["chr"]),
    ("shatter", "Shatter", "{1}{R}", 2.0, "Instant", "R", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "tmp", "7ed"]),
    ("shivan-dragon", "Shivan Dragon", "{4}{R}{R}", 6.0, "Creature — Dragon", "R", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    ("kird-ape", "Kird Ape", "{R}", 1.0, "Creature — Ape", "R", "legal", "legal", 0, "arn", "Arabian Nights", ["3ed"]),
    ("atog", "Atog", "{1}{R}", 2.0, "Creature — Atog", "R", "legal", "legal", 0, "atq", "Antiquities", ["3ed", "5ed"]),
    # Green (9)
    ("llanowar-elves", "Llanowar Elves", "{G}", 1.0, "Creature — Elf Druid", "G", "legal", "legal", 0, "lea", "Limited Edition Alpha", ["2ed", "4ed", "7ed"]),
    ("naturalize", "Naturalize", "{1}{G}", 2.0, "Instant", "G", "legal", "not_legal", 0, "ons", "Onslaught", []),
    ("rancor", "Rancor", "{G}", 1.0, "Enchantment — Aura", "G", "legal", "not_legal", 0, "ulg", "Urza's Legacy", []),
    ("survival-of-the-fittest", "Survival of the Fittest", "{1}{G}", 2.0, "Enchantment", "G", "legal", "not_legal", 1, "exo", "Exodus", []),
    ("wild-mongrel", "Wild Mongrel", "{1}{G}", 2.0, "Creature — Dog", "G", "legal", "not_legal", 0, "ody", "Odyssey", []),
    ("choke", "Choke", "{2}{G}", 3.0, "Enchantment", "G", "legal", "not_legal", 0, "tmp", "Tempest", ["8ed"]),
    ("erhnam-djinn", "Erhnam Djinn", "{3}{G}", 4.0, "Creature — Djinn", "G", "legal", "legal", 0, "arn", "Arabian Nights", ["chr", "jud"]),
    ("rofellos", "Rofellos, Llanowar Emissary", "{G}{G}", 2.0, "Legendary Creature — Elf Druid", "G", "legal", "not_legal", 1, "uds", "Urza's Destiny", []),
    # Multicolor & split (6)
    ("fire-ice", "Fire // Ice", "{1}{R} // {1}{U}", 4.0, "Instant // Instant", "RU", "legal", "not_legal", 0, "apc", "Apocalypse", []),
    ("psychatog", "Psychatog", "{1}{U}{B}", 3.0, "Creature — Atog", "BU", "legal", "not_legal", 0, "ody", "Odyssey", []),
    ("vindicate", "Vindicate", "{1}{W}{B}", 3.0, "Sorcery", "BW", "legal", "not_legal", 0, "apc", "Apocalypse", []),
    ("pernicious-deed", "Pernicious Deed", "{1}{B}{G}", 3.0, "Enchantment", "BG", "legal", "not_legal", 0, "apc", "Apocalypse", []),
    ("lim-duls-vault", "Lim-Dûl's Vault", "{U}{B}", 2.0, "Instant", "BU", "legal", "not_legal", 0, "all", "Alliances", []),
    # Rare tech cards (played in <= 2 lists, at least one in a non-league Top 8)
    ("humility", "Humility", "{2}{W}{W}", 4.0, "Enchantment", "W", "legal", "not_legal", 1, "tmp", "Tempest", []),
    ("opalescence", "Opalescence", "{2}{W}{W}", 4.0, "Enchantment", "W", "legal", "not_legal", 1, "uds", "Urza's Destiny", []),
    ("the-abyss", "The Abyss", "{3}{B}", 4.0, "World Enchantment", "B", "not_legal", "legal", 1, "leg", "Legends", []),
    ("nether-void", "Nether Void", "{3}{B}", 4.0, "World Enchantment", "B", "not_legal", "legal", 1, "leg", "Legends", []),
    # Card with NO price row (exercises missing > 0)
    ("unpriced-relic", "Relic Barrier", "{2}", 2.0, "Artifact", "", "legal", "legal", 0, "5dn", "Fifth Dawn", ["leg"]),
]

OID = {row[0]: f"oid-{i:03d}" for i, row in enumerate(CARDS, 1)}
NAME_BY_KEY = {row[0]: row[1] for row in CARDS}

SET_NAMES = {
    "lea": "Limited Edition Alpha",
    "leb": "Limited Edition Beta",
    "2ed": "Unlimited Edition",
    "ced": "Collectors' Edition",
    "3ed": "Revised Edition",
    "arn": "Arabian Nights",
    "atq": "Antiquities",
    "leg": "Legends",
    "drk": "The Dark",
    "sum": "Summer Magic",
    "4ed": "Fourth Edition",
    "5ed": "Fifth Edition",
    "6ed": "Classic Sixth Edition",
    "7ed": "Seventh Edition",
    "8ed": "Eighth Edition",
    "ice": "Ice Age",
    "all": "Alliances",
    "chr": "Chronicles",
    "tmp": "Tempest",
    "sth": "Stronghold",
    "exo": "Exodus",
    "usg": "Urza's Saga",
    "ulg": "Urza's Legacy",
    "uds": "Urza's Destiny",
    "mmq": "Mercadian Masques",
    "nem": "Nemesis",
    "inv": "Invasion",
    "apc": "Apocalypse",
    "ody": "Odyssey",
    "jud": "Judgment",
    "ons": "Onslaught",
    "scg": "Scourge",
    "wth": "Weatherlight",
    "5dn": "Fifth Dawn",
    "tpr": "Tempest Remastered",
    "tsb": "Time Spiral Timeshifted",
}

PM_ARCHETYPES = [
    (1, "Sligh", "aggro", "Mono-red beatdown with burn."),
    (2, "UW Control", "control", "White-blue sweepers and countermagic."),
    (3, "The Rock", "midrange", "Black-green attrition and Pernicious Deed."),
    (4, "Stiflenought", "tempo", "Blue-black/red tempo disruption."),
    (5, "Replenish", "combo", "Enchantment combo around Replenish."),
    (6, "Goblins", "aggro", "Tribal red aggro."),
]

# Base 60-card main + 15-card side templates for Premodern archetypes.
# Designed so `nth(10)` (the 11th most-played card) appears main-deck across multiple archetypes.
PM_TEMPLATES = {
    1: {  # Sligh (R)
        "main": [
            ("mountain", 16), ("wasteland", 4), ("mishras-factory", 4), ("rishadan-port", 4),
            ("lightning-bolt", 4), ("jackal-pup", 4), ("cursed-scroll", 4), ("fire-ice", 4),
            ("kird-ape", 4), ("shivan-dragon", 4), ("blood-moon", 4), ("powder-keg", 4),
        ],
        "side": [
            ("pyroblast", 3), ("red-elemental-blast", 3), ("pyroclasm", 3), ("boil", 2),
            ("shatter", 2), ("tormods-crypt", 2),
        ],
    },
    2: {  # UW Control (WU)
        "main": [
            ("plains", 8), ("island", 8), ("flooded-strand", 4), ("wasteland", 4), ("mishras-factory", 4),
            ("swords-to-plowshares", 4), ("counterspell", 4), ("wrath-of-god", 4), ("disenchant", 4),
            ("opt", 4), ("powder-keg", 4), ("serra-angel", 4), ("mox-diamond", 4),
        ],
        "side": [
            ("hydroblast", 3), ("blue-elemental-blast", 2), ("cop-red", 2), ("warmth", 2),
            ("aura-of-silence", 2), ("tormods-crypt", 2), ("back-to-basics", 2),
        ],
    },
    3: {  # The Rock (BG)
        "main": [
            ("swamp", 8), ("forest", 8), ("wasteland", 4), ("city-of-brass", 4), ("mishras-factory", 4),
            ("duress", 4), ("cabal-therapy", 4), ("pernicious-deed", 4), ("llanowar-elves", 4),
            ("wild-mongrel", 4), ("survival-of-the-fittest", 4), ("rancor", 4), ("mox-diamond", 4),
        ],
        "side": [
            ("naturalize", 3), ("engineered-plague", 3), ("perish", 2), ("gloom", 2),
            ("choke", 2), ("phyrexian-furnace", 3),
        ],
    },
    4: {  # Stiflenought (UBR)
        "main": [
            ("island", 10), ("swamp", 6), ("polluted-delta", 4), ("wasteland", 4), ("mishras-factory", 4),
            ("counterspell", 4), ("stifle", 4), ("opt", 4), ("psychatog", 4),
            ("fire-ice", 4), ("duress", 4), ("lim-duls-vault", 4), ("powder-keg", 4),
        ],
        "side": [
            ("hydroblast", 3), ("pyroblast", 3), ("engineered-plague", 3), ("tormods-crypt", 3),
            ("tsabos-web", 3),
        ],
    },
    5: {  # Replenish (WU)
        "main": [
            ("plains", 8), ("island", 8), ("flooded-strand", 4), ("serras-sanctum", 4), ("city-of-brass", 4),
            ("replenish", 4), ("counterspell", 4), ("swords-to-plowshares", 4), ("opt", 4),
            ("seal-of-cleansing", 4), ("aura-of-silence", 4), ("mox-diamond", 4), ("vindicate", 4),
        ],
        "side": [
            ("disenchant", 3), ("cop-red", 2), ("cop-black", 2), ("warmth", 3),
            ("tormods-crypt", 3), ("hydroblast", 2),
        ],
    },
    6: {  # Goblins (RG)
        "main": [
            ("mountain", 14), ("forest", 4), ("wasteland", 4), ("rishadan-port", 4), ("gaeas-cradle", 2),
            ("goblin-lackey", 4), ("lightning-bolt", 4), ("jackal-pup", 4), ("kird-ape", 4),
            ("rancor", 4), ("rofellos", 4), ("cursed-scroll", 4), ("mox-diamond", 4),
        ],
        "side": [
            ("pyroblast", 3), ("naturalize", 3), ("pyroclasm", 3), ("blood-moon", 3),
            ("tormods-crypt", 3),
        ],
    },
    None: {  # Unclassified (colorless artifact brew to test "" colors too)
        "main": [
            ("wasteland", 4), ("mishras-factory", 4), ("city-of-brass", 4), ("rishadan-port", 4),
            ("mox-diamond", 4), ("powder-keg", 4), ("tormods-crypt", 4), ("phyrexian-furnace", 4),
            ("cursed-scroll", 4), ("tsabos-web", 4), ("fellwar-stone", 4), ("jayemdae-tome", 4),
            ("unpriced-relic", 4), ("swords-to-plowshares", 4), ("lightning-bolt", 4),
        ],
        "side": [
            ("disenchant", 4), ("pyroblast", 4), ("hydroblast", 4), ("naturalize", 3),
        ],
    },
}

# Old School archetypes and templates (60-card main + 15-card side).
OS_TEMPLATES = {
    "The Deck": {
        "main": [
            ("plains", 6), ("island", 6), ("volcanic-island", 4), ("city-of-brass", 4), ("mishras-factory", 4),
            ("strip-mine", 1), ("library-of-alexandria", 1), ("black-lotus", 1), ("mox-sapphire", 1), ("mox-jet", 1),
            ("sol-ring", 1), ("chaos-orb", 1), ("ancestral-recall", 1), ("time-walk", 1), ("balance", 1),
            ("demonic-tutor", 1), ("mind-twist", 1), ("recall", 1), ("swords-to-plowshares", 4), ("counterspell", 4),
            ("mana-drain", 4), ("disenchant", 4), ("jayemdae-tome", 3), ("serra-angel", 4),
        ],
        "side": [
            ("red-elemental-blast", 3), ("blue-elemental-blast", 3), ("cop-red", 2), ("cop-black", 2),
            ("tormods-crypt", 2), ("blood-moon", 3),
        ],
    },
    "UR Counterburn": {
        "main": [
            ("island", 8), ("mountain", 8), ("volcanic-island", 4), ("mishras-factory", 4), ("strip-mine", 1),
            ("black-lotus", 1), ("mox-sapphire", 1), ("sol-ring", 1), ("chaos-orb", 1), ("ancestral-recall", 1),
            ("time-walk", 1), ("lightning-bolt", 4), ("chain-lightning", 4), ("counterspell", 4), ("mana-drain", 4),
            ("control-magic", 3), ("shivan-dragon", 3), ("fellwar-stone", 4), ("shatter", 3),
        ],
        "side": [
            ("red-elemental-blast", 4), ("blue-elemental-blast", 4), ("blood-moon", 3), ("tormods-crypt", 2),
            ("cop-red", 2),
        ],
    },
    "Mono Black": {
        "main": [
            ("swamp", 16), ("mishras-factory", 4), ("strip-mine", 1), ("black-lotus", 1), ("mox-jet", 1),
            ("sol-ring", 1), ("chaos-orb", 1), ("demonic-tutor", 1), ("mind-twist", 1),
            ("dark-ritual", 4), ("hypnotic-specter", 4), ("juzam-djinn", 4), ("sengir-vampire", 4),
            ("gloom", 3), ("fellwar-stone", 4), ("tormods-crypt", 3), ("swords-to-plowshares", 4), ("disenchant", 3),
        ],
        "side": [
            ("gloom", 2), ("cop-black", 3), ("tormods-crypt", 2), ("shatter", 4), ("unpriced-relic", 4),
        ],
    },
    "ErhnamGeddon": {
        "main": [
            ("plains", 8), ("forest", 8), ("city-of-brass", 4), ("mishras-factory", 4), ("strip-mine", 1),
            ("black-lotus", 1), ("sol-ring", 1), ("chaos-orb", 1), ("balance", 1),
            ("llanowar-elves", 4), ("erhnam-djinn", 4), ("serra-angel", 4), ("swords-to-plowshares", 4),
            ("disenchant", 4), ("armageddon", 4), ("kird-ape", 4), ("lightning-bolt", 3),
        ],
        "side": [
            ("cop-red", 3), ("cop-black", 3), ("red-elemental-blast", 3), ("tormods-crypt", 3), ("wrath-of-god", 3),
        ],
    },
    "Atog": {
        "main": [
            ("mountain", 10), ("island", 6), ("volcanic-island", 4), ("mishras-factory", 4), ("strip-mine", 1),
            ("black-lotus", 1), ("mox-sapphire", 1), ("mox-jet", 1), ("sol-ring", 1), ("chaos-orb", 1),
            ("ancestral-recall", 1), ("time-walk", 1), ("atog", 4), ("lightning-bolt", 4), ("chain-lightning", 4),
            ("kird-ape", 4), ("fellwar-stone", 4), ("counterspell", 4), ("shatter", 4),
        ],
        "side": [
            ("red-elemental-blast", 4), ("blue-elemental-blast", 3), ("blood-moon", 4), ("tormods-crypt", 4),
        ],
    },
    None: {
        "main": [
            ("city-of-brass", 4), ("mishras-factory", 4), ("strip-mine", 1), ("black-lotus", 1), ("sol-ring", 1),
            ("chaos-orb", 1), ("fellwar-stone", 4), ("jayemdae-tome", 4), ("tormods-crypt", 4), ("unpriced-relic", 4),
            ("plains", 8), ("mountain", 8), ("swords-to-plowshares", 4), ("lightning-bolt", 4), ("disenchant", 4), ("wrath-of-god", 4),
        ],
        "side": [
            ("cop-red", 4), ("red-elemental-blast", 4), ("blue-elemental-blast", 4), ("gloom", 3),
        ],
    },
}

OS_POINTS = [
    ("Black Lotus", 4),
    ("Ancestral Recall", 4),
    ("Time Walk", 3),
    ("Mox Sapphire", 3),
    ("Mox Jet", 3),
    ("Library of Alexandria", 3),
    ("Mind Twist", 3),
    ("Strip Mine", 2),
    ("Balance", 2),
    ("Demonic Tutor", 2),
    ("Sol Ring", 1),
    ("Chaos Orb", 1),
]


def _rank_fields(pos):
    if pos == 1:
        return "1", 1, 1
    if pos == 2:
        return "2", 2, 2
    if pos <= 4:
        return "3-4", 3, 4
    if pos <= 8:
        return "5-8", 5, 8
    return str(pos), pos, pos


def _seed_cards_and_prices(con):
    cm_id = 1000
    for idx, (key, name, mana_cost, cmc, type_line, colors, pm, os_leg, reserved, orig_set, orig_name, extra_sets) in enumerate(CARDS, 1):
        oid = OID[key]
        orig_sf_id = f"sf-{key}-{orig_set}"
        con.execute(
            """INSERT INTO cards (oracle_id, name, mana_cost, cmc, type_line, colors, premodern, oldschool,
                                  image_small, image_normal, scryfall_uri, original_id, reserved, artist)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (oid, name, mana_cost, cmc, type_line, colors, pm, os_leg,
             f"https://cards.scryfall.io/small/{orig_sf_id}.jpg",
             f"https://cards.scryfall.io/normal/{orig_sf_id}.jpg",
             f"https://scryfall.com/card/{orig_set}/{idx}",
             orig_sf_id, reserved, f"Artist {(idx % 7) + 1}"),
        )
        # Card names for os_lists resolution (full name + first half of split card)
        con.execute("INSERT OR IGNORE INTO card_names (norm_name, oracle_id) VALUES (?, ?)", (norm_card(name), oid))
        if " // " in name:
            con.execute("INSERT OR IGNORE INTO card_names (norm_name, oracle_id) VALUES (?, ?)",
                        (norm_card(name.split(" // ")[0]), oid))

        all_sets = [orig_set] + [s for s in extra_sets if s != orig_set]
        best_eur = None  # (price, sf_id, cm_id)
        best_usd = None  # (price, sf_id, tcg_id)
        best_ce_eur = None
        best_ce_usd = None
        orig_eur = orig_usd = None
        orig_cm = orig_tcg = None

        for s_i, sc in enumerate(all_sets):
            cm_id += 1
            sf_id = f"sf-{key}-{sc}"
            tcg_id = 50000 + cm_id
            is_ce = sc in ("ced", "cei")
            # Distinct deterministic prices (no ties between cards).
            base_eur = round(1.13 + idx * 0.47 + (18.0 if sc == "lea" else 8.0 if sc in ("leb", "arn", "leg", "sum") else 3.0 if sc == "2ed" else 0.5 if is_ce else 0.2 * s_i), 2)
            base_usd = round(base_eur * 1.17 + 0.11, 2)
            con.execute(
                """INSERT INTO printings (scryfall_id, oracle_id, set_code, set_name, released_at, cardmarket_id,
                                          tcgplayer_id, image_normal, eur, usd, set_type, collector_number, promo,
                                          digital, oversized, oldschool)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)""",
                (sf_id, oid, sc, SET_NAMES.get(sc, sc.upper()), f"199{min(9, 3 + s_i)}-01-01", cm_id, tcg_id,
                 f"https://cards.scryfall.io/normal/{sf_id}.jpg", base_eur, base_usd,
                 "memorabilia" if is_ce else "expansion", str(idx),
                 "legal" if (os_leg != "not_legal" and not is_ce) else "not_legal"),
            )
            if key != "unpriced-relic":
                # Exercise all 3 TREND_OK branches across printings on latest date:
                # normal trended, trend < low*0.5 (falls back to low), and unlisted (low IS NULL) on one printing.
                if s_i == 0 and idx % 9 == 0:
                    low, trend = base_eur, round(base_eur * 0.25, 2)  # TREND_OK false -> uses low
                elif s_i == 1 and idx % 11 == 0:
                    low, trend = None, base_eur  # unlisted (low IS NULL)
                else:
                    low, trend = round(base_eur * 0.9, 2), base_eur
                con.execute(
                    "INSERT INTO cm_prices (date, id_product, low, trend, avg, avg1, avg7, avg30) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    ("2026-05-01", cm_id, low, round(trend * 0.95, 2), trend, trend, trend, round(trend * 0.92, 2)),
                )
                con.execute(
                    "INSERT INTO cm_prices (date, id_product, low, trend, avg, avg1, avg7, avg30) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    ("2026-06-01", cm_id, low, trend, trend, trend, trend, round(trend * 0.94, 2)),
                )
                con.execute("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES (?, ?, ?)",
                            ("2026-05-01", sf_id, round(base_usd * 0.93, 2)))
                con.execute("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES (?, ?, ?)",
                            ("2026-06-01", sf_id, base_usd))

                eff_eur = trend if (low is not None and trend >= low * 0.5) else (low if low is not None else trend)
                if s_i == 0:
                    orig_eur, orig_usd, orig_cm, orig_tcg = eff_eur, base_usd, cm_id, tcg_id
                if not is_ce:
                    if best_eur is None or eff_eur < best_eur[0]:
                        best_eur = (eff_eur, sf_id, cm_id)
                    if best_usd is None or base_usd < best_usd[0]:
                        best_usd = (base_usd, sf_id, tcg_id)
                if best_ce_eur is None or eff_eur < best_ce_eur[0]:
                    best_ce_eur = (eff_eur, sf_id, cm_id)
                if best_ce_usd is None or base_usd < best_ce_usd[0]:
                    best_ce_usd = (base_usd, sf_id, tcg_id)

        # Add one digital=1 and one oversized=1 printing for a couple cards to test filtering in card_rules.
        if idx in (1, 17, 23):
            cm_id += 1
            con.execute(
                """INSERT INTO printings (scryfall_id, oracle_id, set_code, set_name, released_at, cardmarket_id,
                                          tcgplayer_id, image_normal, eur, usd, set_type, collector_number, promo,
                                          digital, oversized, oldschool)
                   VALUES (?, ?, 'lea', 'Limited Edition Alpha', '1993-08-05', ?, ?, NULL, 0.01, 0.01, 'box', '999', 0, ?, ?, 'not_legal')""",
                (f"sf-{key}-ignored", oid, cm_id, 90000 + cm_id, 1 if idx != 23 else 0, 1 if idx == 23 else 0),
            )
            con.execute("INSERT INTO cm_prices (date, id_product, low, trend, avg, avg1, avg7, avg30) VALUES ('2026-06-01', ?, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01)", (cm_id,))

        if key != "unpriced-relic" and best_eur and best_usd:
            row = (oid, "2026-06-01", orig_sf_id, orig_cm, orig_eur, orig_eur,
                   best_eur[1], best_eur[2], best_eur[0], best_eur[0],
                   "2026-06-01", orig_tcg, orig_usd, best_usd[1], best_usd[2], best_usd[0])
            con.execute(
                """INSERT INTO card_prices (oracle_id, date, original_id, original_cm_id, original_price, original_trend,
                                            cheapest_id, cheapest_cm_id, cheapest_price, cheapest_trend, usd_date,
                                            original_tcg_id, original_usd, cheapest_usd_id, cheapest_usd_tcg_id, cheapest_usd)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                row,
            )
            if os_leg != "not_legal":
                con.execute(
                    """INSERT INTO os_card_prices (oracle_id, date, original_id, original_cm_id, original_price, original_trend,
                                                   cheapest_id, cheapest_cm_id, cheapest_price, cheapest_trend, usd_date,
                                                   original_tcg_id, original_usd, cheapest_usd_id, cheapest_usd_tcg_id, cheapest_usd)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    row,
                )
                ce_eur = best_ce_eur or best_eur
                ce_usd = best_ce_usd or best_usd
                con.execute(
                    """INSERT INTO os_ce_card_prices (oracle_id, date, original_id, original_cm_id, original_price, original_trend,
                                                      cheapest_id, cheapest_cm_id, cheapest_price, cheapest_trend, usd_date,
                                                      original_tcg_id, original_usd, cheapest_usd_id, cheapest_usd_tcg_id, cheapest_usd)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (oid, "2026-06-01", orig_sf_id, orig_cm, orig_eur, orig_eur,
                     ce_eur[1], ce_eur[2], round(ce_eur[0] * 0.72, 2), round(ce_eur[0] * 0.72, 2),
                     "2026-06-01", orig_tcg, orig_usd, ce_usd[1], ce_usd[2], round(ce_usd[0] * 0.72, 2)),
                )

    con.executemany(
        "INSERT INTO bans (card, oracle_id, change, date, source) VALUES (?, ?, ?, ?, ?)",
        [
            ("Mind Twist", OID["mind-twist"], "banned", "2025-12-01", "premodernmagic.com"),
            ("Balance", OID["balance"], "banned", "2026-03-01", "premodernmagic.com"),
        ],
    )


def _insert_pm_deck_cards(con, deck_id, aid, *, tech_main=(), tech_side=(), short_main=False, add_raw=False):
    tpl = PM_TEMPLATES[aid]
    main = dict(tpl["main"])
    side = dict(tpl["side"])
    for k, q in tech_main:
        main[k] = q
    for k, q in tech_side:
        side[k] = q
    if short_main:
        # Trim to < 60 cards (MAIN_MIN) to test typicalList's full-deck preference.
        first_k = next(iter(main))
        main[first_k] = max(1, main[first_k] - 4)
    for k, qty in main.items():
        con.execute(
            "INSERT OR REPLACE INTO deck_cards (deck_id, board, raw_name, set_code, qty, oracle_id) VALUES (?, 'main', ?, NULL, ?, ?)",
            (deck_id, NAME_BY_KEY[k], qty, OID[k]),
        )
    for k, qty in side.items():
        con.execute(
            "INSERT OR REPLACE INTO deck_cards (deck_id, board, raw_name, set_code, qty, oracle_id) VALUES (?, 'side', ?, NULL, ?, ?)",
            (deck_id, NAME_BY_KEY[k], qty, OID[k]),
        )
    if add_raw:
        con.execute(
            "INSERT OR REPLACE INTO deck_cards (deck_id, board, raw_name, set_code, qty, oracle_id) VALUES (?, 'side', 'Unmatched Mystery Card', NULL, 1, NULL)",
            (deck_id,),
        )


def _seed_premodern(con):
    con.executemany("INSERT INTO archetypes (id, name, macro, summary) VALUES (?, ?, ?, ?)", PM_ARCHETYPES)

    # 20 primary Premodern events across 8 months (2025-11 .. 2026-06) + 1 twin + 1 duplicate + 1 replaced.
    # (tag, source, name, date, players, platform, country, kind, all_records, n_decks, arch_cycle, tech_card)
    event_specs = [
        ("pm-nov-es", "tcdecks", "Madrid Premodern Open", "2025-11-15", 20, "paper", "Spain", "event", 0, 18, [1, 2, 3, 4, 5, 6], "armageddon"),
        ("pm-nov-mtgo", "mtgo", "MTGO Premodern Challenge 32", "2025-11-22", 32, "mtgo", None, "challenge", 1, 14, [2, 4, 1, 3, 5, 6], "back-to-basics"),
        ("pm-dec-us", "topdeck", "Boston Premodern 32", "2025-12-12", 32, "paper", "United States", "event", 1, 16, [3, 1, 2, 6, 4, 5], "vindicate"),
        ("pm-dec-lg", "mtgtop8", "MTGO Premodern League", "2025-12-20", 16, "mtgo", None, "league", 0, 8, [1, 4, 2, 6], "tsabos-web"),
        ("pm-jan-de", "tcdecks", "Berlin Premodern Monthly", "2026-01-10", 20, "paper", "Germany", "event", 0, 18, [4, 3, 2, 1, 6, 5], "serra-angel"),
        ("pm-jan-mtgo", "mtgo", "MTGO Premodern Challenge 40", "2026-01-24", 40, "mtgo", None, "challenge", 1, 14, [2, 1, 4, 3, 5, 6], "control-magic"),
        ("pm-feb-es", "tcdecks", "Barcelona Premodern Championship", "2026-02-08", 36, "paper", "Spain", "event", 0, 30, [1, 2, 3, 4, 5, 6], "seal-of-cleansing"),
        ("pm-feb-web", "tcdecks", "European Webcam Premodern", "2026-02-19", 16, "webcam", "Germany", "event", 0, 14, [3, 5, 2, 1, 4, 6], "fellwar-stone"),
        ("pm-feb-lg", "mtgtop8", "MTGO Premodern League", "2026-02-26", 16, "mtgo", None, "league", 0, 8, [4, 2, 1, 3], "jayemdae-tome"),
        ("pm-mar-us", "topdeck", "Seattle Premodern Open", "2026-03-08", 32, "paper", "United States", "event", 1, 16, [1, 3, 2, 4, 6, 5], "aura-of-silence"),
        ("pm-mar-es", "tcdecks", "Valencia Premodern Cup", "2026-03-21", 20, "paper", "Spain", "event", 0, 18, [2, 1, 3, 5, 4, 6], "warmth"),
        ("pm-mar-mtgo", "mtgo", "MTGO Premodern Challenge 32", "2026-03-28", 32, "mtgo", None, "challenge", 1, 14, [4, 2, 3, 1, 5, 6], "boil"),
        ("pm-apr-es", "tcdecks", "Madrid Spring Premodern", "2026-04-11", 36, "paper", "Spain", "event", 0, 30, [1, 2, 3, 4, 5, 6], "choke"),
        ("pm-apr-us", "topdeck", "Chicago Premodern 40", "2026-04-19", 40, "paper", "United States", "event", 1, 16, [3, 2, 1, 4, 5, 6], "gloom"),
        ("pm-apr-mtgo", "mtgo", "MTGO Premodern Challenge 32", "2026-04-25", 32, "mtgo", None, "challenge", 1, 14, [2, 4, 1, 3, 6, 5], "perish"),
        ("pm-may-de", "tcdecks", "Munich Premodern Open", "2026-05-09", 20, "paper", "Germany", "event", 0, 18, [1, 2, 3, 4, 5, 6], "cop-red"),
        ("pm-may-es", "tcdecks", "Bilbao Premodern Trial", "2026-05-18", 24, "paper", "Spain", "event", 0, 20, [2, 3, 1, 4, 5, 6], "cop-black"),
        ("pm-may-lg", "mtgtop8", "MTGO Premodern League", "2026-05-24", 16, "mtgo", None, "league", 0, 8, [1, 2, 4, 6], "shatter"),
        ("pm-jun-es", "tcdecks", "Madrid Summer Premodern", "2026-06-06", 48, "paper", "Spain", "event", 0, 40, [1, 2, 3, 4, 5, 6], "blood-moon"),
        ("pm-jun-us", "topdeck", "NYC Premodern Championship", "2026-06-14", 36, "paper", "United States", "event", 1, 16, [2, 1, 3, 4, 5, 6], "recall"),
        ("pm-jun-mtgo", "mtgo", "MTGO Premodern Challenge 40", "2026-06-21", 40, "mtgo", None, "challenge", 1, 14, [4, 1, 2, 3, 6, 5], "erhnam-djinn"),
    ]

    ev_ids = {}
    deck_seq = 0
    ev_decks = {}
    for ev_i, (tag, source, name, day, players, platform, country, kind, all_rec, n_decks, cycle, tech) in enumerate(event_specs, 1):
        eid = db.upsert_event(
            con, source, tag, name=name, date=day, players=players, platform=platform,
            url=f"https://example.test/{source}/{tag}", country=country, kind=kind, all_records=all_rec,
        )
        ev_ids[tag] = eid
        ev_decks[tag] = []
        for pos in range(1, n_decks + 1):
            deck_seq += 1
            rank_text, rank_low, rank_high = _rank_fields(pos)
            if pos == n_decks and source in ("tcdecks", "topdeck"):
                aid = None  # include Unclassified decks (also exercises TopDeck unclassified exclusion!)
            else:
                aid = cycle[(pos - 1) % len(cycle)]
            # Some tcdecks decks lack a list to populate listless_months / typical_ranges (keep top 8 listed).
            has_list = 0 if (source == "tcdecks" and pos > 10 and pos % 5 == 0) else 1
            # For twin event pm-feb-es, first 4 decks get their lists via deck_links from mtgtop8 twin.
            if tag == "pm-feb-es" and pos <= 4:
                has_list = 0
            wins = losses = draws = None
            if all_rec:
                wins = max(1, 6 - (pos - 1) // 3)
                losses = max(0, (pos - 1) // 3)
                draws = 1 if (source == "topdeck" and pos % 4 == 0) else (0 if source == "topdeck" else None)
            arch_name = next((a[1] for a in PM_ARCHETYPES if a[0] == aid), "Unclassified")
            did = db.upsert_deck(
                con, source, f"{tag}-d{pos}", event_id=eid, player=f"Player {ev_i}-{pos}",
                archetype=arch_name if aid else None, rank_text=rank_text, rank_low=rank_low, rank_high=rank_high,
                url=f"https://example.test/{source}/deck/{deck_seq}", has_list=has_list,
                archetype_id=aid, archetype_method="tcdecks" if aid else None,
                wins=wins, losses=losses, draws=draws,
            )
            ev_decks[tag].append((did, aid, pos, has_list))
            if has_list:
                extra_main = [(tech, 2)] if pos <= 4 else []
                extra_side = []
                # Inject 2 rare cards in <= 2 lists, at least one in a non-league Top 8!
                if tag == "pm-may-de" and pos == 2:
                    extra_main.append(("humility", 2))
                if tag == "pm-jun-es" and pos == 1:
                    extra_main.append(("opalescence", 2))
                if tag == "pm-may-es" and pos == 10:
                    extra_main.append(("humility", 1))
                # Inject unpriced card on a few decks so missing > 0 is exercised
                if pos == 3 and ev_i % 3 == 0:
                    extra_side.append(("unpriced-relic", 1))
                _insert_pm_deck_cards(
                    con, did, aid, tech_main=extra_main, tech_side=extra_side,
                    short_main=(tag == "pm-apr-es" and pos == 9),
                    add_raw=(pos == 1 and ev_i in (1, 7, 13, 19)),
                )

    # Twin MTGTop8 event linked via same_as to pm-feb-es, with deck_links providing lists for pos 1..4
    twin_eid = db.upsert_event(
        con, "mtgtop8", "pm-feb-es-t8", name="Barcelona Premodern Championship (T8)", date="2026-02-08",
        players=36, platform="paper", url="https://example.test/mtgtop8/pm-feb-es-t8",
        country="Spain", kind="event", same_as=ev_ids["pm-feb-es"],
    )
    for tc_did, aid, pos, _ in ev_decks["pm-feb-es"][:4]:
        deck_seq += 1
        rank_text, rank_low, rank_high = _rank_fields(pos)
        t8_did = db.upsert_deck(
            con, "mtgtop8", f"pm-feb-es-t8-d{pos}", event_id=twin_eid, player=f"Player 7-{pos}",
            archetype=next(a[1] for a in PM_ARCHETYPES if a[0] == aid),
            rank_text=rank_text, rank_low=rank_low, rank_high=rank_high,
            url=f"https://example.test/mtgtop8/deck/{deck_seq}", has_list=1,
            archetype_id=aid, archetype_method="linked",
        )
        _insert_pm_deck_cards(con, t8_did, aid, tech_main=[("seal-of-cleansing", 2)])
        con.execute("INSERT INTO deck_links (tc_deck_id, t8_deck_id, method) VALUES (?, ?, 'name')", (tc_did, t8_did))

    # Duplicate event (excluded by duplicate_of) and replaced event (excluded by replaced_by)
    dup_eid = db.upsert_event(
        con, "tcdecks", "pm-nov-es-dup", name="Madrid Premodern Open (Dup)", date="2025-11-15",
        players=20, platform="paper", country="Spain", kind="event", duplicate_of=ev_ids["pm-nov-es"],
    )
    db.upsert_deck(con, "tcdecks", "pm-dup-d1", event_id=dup_eid, player="Dup Player", archetype="Sligh",
                   rank_text="1", rank_low=1, rank_high=1, has_list=0, archetype_id=1)

    rep_eid = db.upsert_event(
        con, "mtgtop8", "pm-nov-mtgo-rep", name="MTGO Premodern Challenge 32 (T8)", date="2025-11-22",
        players=32, platform="mtgo", kind="challenge", replaced_by=ev_ids["pm-nov-mtgo"],
    )
    db.upsert_deck(con, "mtgtop8", "pm-rep-d1", event_id=rep_eid, player="Rep Player", archetype="UW Control",
                   rank_text="1", rank_low=1, rank_high=1, has_list=0, archetype_id=2)

    # Pre-existing matches (round 1) for TopDeck events (including wins, losses, draws, and an unclassified deck)
    match_id = 0
    for tag in ("pm-dec-us", "pm-mar-us", "pm-apr-us", "pm-jun-us"):
        decks = ev_decks[tag]
        for t_i in range(0, len(decks) - 1, 2):
            match_id += 1
            da, db_id = decks[t_i][0], decks[t_i + 1][0]
            winner = None if t_i % 6 == 0 else (db_id if t_i % 4 == 0 else da)
            con.execute(
                "INSERT INTO matches (id, event_id, round, round_label, table_no, deck_a, deck_b, winner, top_cut) VALUES (?, ?, 1, '1', ?, ?, ?, ?, 0)",
                (match_id, ev_ids[tag], t_i // 2 + 1, da, db_id, winner),
            )


def _insert_os_deck_cards(con, deck_id, arch, *, tech_main=(), tech_side=(), short_main=False, add_raw=False):
    tpl = OS_TEMPLATES[arch]
    main = dict(tpl["main"])
    side = dict(tpl["side"])
    for k, q in tech_main:
        main[k] = q
    for k, q in tech_side:
        side[k] = q
    if short_main:
        first_k = next(iter(main))
        main[first_k] = max(1, main[first_k] - 4)
    for k, qty in main.items():
        con.execute("INSERT OR REPLACE INTO os_deck_cards (deck_id, board, card, qty) VALUES (?, 'main', ?, ?)",
                    (deck_id, NAME_BY_KEY[k], qty))
    for k, qty in side.items():
        con.execute("INSERT OR REPLACE INTO os_deck_cards (deck_id, board, card, qty) VALUES (?, 'side', ?, ?)",
                    (deck_id, NAME_BY_KEY[k], qty))
    if add_raw:
        con.execute("INSERT OR REPLACE INTO os_deck_cards (deck_id, board, card, qty) VALUES (?, 'side', 'Unknown Old School Card', 1)",
                    (deck_id,))
    main_tot = sum(main.values())
    side_tot = sum(side.values()) + (1 if add_raw else 0)
    con.execute("INSERT OR REPLACE INTO os_deck_fetch (deck_id, status, main, side, fetched) VALUES (?, 'ok', ?, ?, '2026-06-01T00:00:00Z')",
                (deck_id, main_tot, side_tot))


def _seed_oldschool(con):
    oldschool.connect(con)
    oslists.connect(con)
    con.executemany("INSERT INTO os_points (card, points) VALUES (?, ?)", OS_POINTS)

    # 12 Old School events spanning 25 months (2024-06 .. 2026-06) so both the 12m window and previous 12m window
    # exist in win_ranges, and X-points (>= 2026-01-01) cover lists, totals, and neither.
    # (sid, name, date, players, platform, variant, ruleset, country, n_decks, list_mode, arch_cycle, tech)
    os_specs = [
        ("os-1", "Stockholm Swedish Old School", "2024-06-15", 20, "paper", "swedish", "swedish", "Sweden", 18, "all", ["The Deck", "UR Counterburn", "Mono Black", "ErhnamGeddon", "Atog"], "serra-angel"),
        ("os-2", "Chicago Eternal Central Open", "2024-10-12", 36, "paper", "ec", "ec", "United States", 30, "all", ["UR Counterburn", "The Deck", "Atog", "Mono Black", "ErhnamGeddon"], "shivan-dragon"),
        ("os-3", "MTGO Old School Classic", "2025-02-15", 32, "mtgo", "atlantic", "atlantic", None, 16, "all", ["The Deck", "Atog", "UR Counterburn", "Mono Black", "ErhnamGeddon"], "control-magic"),
        ("os-4", "Madrid Atlantic Cup", "2025-05-10", 20, "paper", "atlantic", "atlantic", "Spain", 18, "some", ["Mono Black", "ErhnamGeddon", "The Deck", "UR Counterburn", "Atog"], "armageddon"),
        ("os-5", "Gothenburg Swedish Summer", "2025-08-16", 36, "paper", "swedish", "swedish", "Sweden", 30, "all", ["The Deck", "UR Counterburn", "Mono Black", "ErhnamGeddon", "Atog"], "wrath-of-god"),
        ("os-6", "Webcam Eternal Central Brawl", "2025-11-22", 20, "webcam", "ec", "ec", "United States", 18, "all", ["Atog", "The Deck", "UR Counterburn", "ErhnamGeddon", "Mono Black"], "jayemdae-tome"),
        ("os-7", "MTGO Old School League", "2026-01-18", 16, "mtgo", "ec", "ec", None, 8, "all", ["UR Counterburn", "Atog", "The Deck", "Mono Black"], "blood-moon"),
        # X-point events >= 2026-01-01:
        ("os-8", "Madrid X-Points Open", "2026-02-14", 36, "paper", "xpoint", "xpoint", "Spain", 30, "all", ["The Deck", "UR Counterburn", "Mono Black", "ErhnamGeddon", "Atog"], "recall"),
        ("os-9", "Stockholm X-Points Totals Event", "2026-03-21", 20, "paper", "xpoint", "xpoint", "Sweden", 16, "totals", ["Mono Black", "The Deck", "Atog", "UR Counterburn", "ErhnamGeddon"], "gloom"),
        ("os-10", "Barcelona X-Points Spring", "2026-04-12", 24, "paper", "xpoint", "xpoint", "Spain", 20, "all", ["UR Counterburn", "The Deck", "ErhnamGeddon", "Mono Black", "Atog"], "fellwar-stone"),
        ("os-11", "MTGO Old School Challenge", "2026-05-16", 36, "mtgo", "ec", "ec", None, 16, "all", ["The Deck", "Atog", "Mono Black", "UR Counterburn", "ErhnamGeddon"], "shatter"),
        ("os-12", "NYC X-Points No-Data Event", "2026-05-24", 16, "paper", "xpoint", "xpoint", "United States", 12, "none", ["ErhnamGeddon", "The Deck", "Atog", "Mono Black"], "kird-ape"),
        ("os-13", "Madrid X-Points Championship", "2026-06-14", 40, "paper", "xpoint", "xpoint", "Spain", 34, "all", ["The Deck", "UR Counterburn", "Mono Black", "ErhnamGeddon", "Atog"], "sengir-vampire"),
    ]

    deck_seq = 0
    for ev_i, (sid, name, day, players, platform, variant, ruleset, country, n_decks, list_mode, cycle, tech) in enumerate(os_specs, 1):
        con.execute(
            """INSERT INTO os_events (source_id, name, date, players, platform, variant, country, url, ruleset, source)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'tcdecks')""",
            (sid, name, day, players, platform, variant, country, f"https://example.test/tcdecks/{sid}", ruleset),
        )
        eid = con.execute("SELECT id FROM os_events WHERE source_id = ?", (sid,)).fetchone()[0]

        for pos in range(1, n_decks + 1):
            deck_seq += 1
            rank_text, rank_low, rank_high = _rank_fields(pos)
            arch = None if pos == n_decks else cycle[(pos - 1) % len(cycle)]
            con.execute(
                """INSERT INTO os_decks (source_id, event_id, player, label, archetype, rank_text, rank_low, rank_high, url, source)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'tcdecks')""",
                (f"{sid}-d{pos}", eid, f"OS Player {ev_i}-{pos}", arch, arch, rank_text, rank_low, rank_high,
                 f"https://example.test/tcdecks/osdeck/{deck_seq}"),
            )
            did = con.execute("SELECT id FROM os_decks WHERE source_id = ?", (f"{sid}-d{pos}",)).fetchone()[0]
            give_list = (list_mode == "all") or (list_mode == "some" and pos <= 10)
            if give_list:
                extra_main = [(tech, 2)] if pos <= 4 else []
                extra_side = []
                if sid == "os-10" and pos == 1:
                    extra_main.append(("the-abyss", 1))
                if sid == "os-13" and pos == 2:
                    extra_main.append(("nether-void", 1))
                if pos == 3 and ev_i % 3 == 0:
                    extra_side.append(("unpriced-relic", 1))
                _insert_os_deck_cards(
                    con, did, arch, tech_main=extra_main, tech_side=extra_side,
                    short_main=(sid == "os-10" and pos == 12),
                    add_raw=(pos == 1 and ev_i in (1, 8, 13)),
                )

        if list_mode == "totals":
            con.executemany(
                "INSERT INTO os_card_totals (event_id, board, card, copies) VALUES (?, ?, ?, ?)",
                [
                    (eid, "main", "Black Lotus", 10),
                    (eid, "main", "Ancestral Recall", 8),
                    (eid, "main", "Strip Mine", 14),
                    (eid, "main", "Sol Ring", 12),
                    (eid, "main", "Swords to Plowshares", 28),
                    (eid, "side", "Red Elemental Blast", 18),
                    (eid, "side", "Balance", 2),
                ],
            )

    # One 7-Points Singleton event (excluded by OS_KEEP)
    con.execute(
        """INSERT INTO os_events (source_id, name, date, players, platform, variant, country, url, ruleset, source)
           VALUES ('os-7pts', '7-Points Singleton Test', '2026-04-01', 16, 'paper', '7pts', 'Spain',
                   'https://example.test/tcdecks/os-7pts', NULL, 'tcdecks')"""
    )


def build_fixture(out_dir):
    """Build deterministic `<out_dir>/premodern.sqlite`, `<out_dir>/oldschool.sqlite`, and `<out_dir>/source.sqlite`."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    src = out / "source.sqlite"
    if src.exists():
        src.unlink()
    con = sqlite3.connect(src)
    try:
        db.init(con)
        _seed_cards_and_prices(con)
        _seed_premodern(con)
        _seed_oldschool(con)
        con.commit()
    finally:
        con.close()
    return metasql.sync(str(src), out)


def main():
    p = argparse.ArgumentParser(description="Build deterministic SQLite fixture for summary-parity.test.ts")
    p.add_argument("out_dir", help="Output directory for premodern.sqlite and oldschool.sqlite")
    args = p.parse_args()
    build_fixture(args.out_dir)


if __name__ == "__main__":
    main()
