// How a card reads against an archetype's lists, and how many lists it takes to say so: the share
// thresholds that make a card core, a staple or an unusual pick, and the list counts below which a
// comparison stays quiet. One place, as lib/evolution.ts EVO_RULES is for the evolution table, so
// the deck page, the builder, Your cards, Build it in steps and the Cards page agree; the UI copy
// ("in under 25% of the lists") reads them from here.

/** Core: in this share of the lists or more (Build it in steps' first step; the builder's ghost rows). */
export const CORE_SHARE = 0.85;
/** Usual picks: in this share of the lists or more (Build it in steps' second step). */
export const USUAL_SHARE = 0.5;
/** Staples: in this share or more. Left out of a deck, they are "missing"; played at another count, a copy gap. */
export const STAPLE_SHARE = 0.6;
/** Unusual picks: in under this share of the lists. */
export const UNUSUAL_SHARE = 0.25;

/** A deck's comparison with its archetype (deck page, Your cards) needs this many of its lists. */
export const MIN_COMPARE_LISTS = 8;
/** Fewer card lists than this read as a hint, not a pattern: the builder greys its comparisons, describe writes no sentence. */
export const MIN_LISTS = 10;

/** Breakouts (Cards page): in under this share of the lists before… */
export const BREAKOUT_MAX_BEFORE = 0.01;
/** …and played at least this many times as often now, in at least BREAKOUT_MIN_LISTS lists, beyond chance. */
export const BREAKOUT_FACTOR = 3;
export const BREAKOUT_MIN_LISTS = 8;
