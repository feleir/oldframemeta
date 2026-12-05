"use client";

/**
 * The deck builder (app/build). Holds the state: the lines, the comparison base (archetype and filters), what
 * is known of each card, the archetype's numbers (fetched from /api/build, cacheable), the cards ticked as owned,
 * "Show card images" (localStorage "build:images") and an undo stack. Every check is a pure function of
 * lib/builder.ts (the Mana tab: lib/mana-odds.ts and lib/deck-stats.ts), run here on each change. Removing a card's
 * last copy takes its row out once the pointer leaves it, with an Undo notice (UndoToast.tsx); the panel's tab is held
 * here so a group's "Suggestions" line in the list can open it.
 *
 * Layout, by width (the page is wider than the site's column from 1280 px: app/build/page.tsx):
 *   - 1280 px and up: three columns, main deck | sideboard | the Checks rail (340 px, sticky without a scrollbar
 *     of its own: useStickyRail.ts).
 *   - 768–1279 px: main deck | sideboard; the checks open in a drawer on the right from a bar that sticks
 *     under the site header (PhoneBar.tsx). Two columns of the list read better there than a squeezed rail.
 *   - Phones: one column, the sideboard under the main deck; a bar at the bottom opens the checks in a sheet.
 *
 *   <Builder initial={{ base, deck, label, lines, cards }} format="premodern" formatName="Premodern" currency="eur" … />
 *
 * Where the deck lives: the URL's fragment (lib/builder.ts encodeState; history.replaceState on each
 * edit, so nothing reloads) and localStorage ("build:last:<format>", for a visit to /build without a
 * fragment). The owned ticks are per card, in localStorage "build:owned", shared by every deck.
 *
 * My decks (lib/saved-decks.ts): decks saved in this browser's localStorage, with export/import to a JSON file.
 *
 * Never losing a deck: when another deck replaces the one in this browser (Start over, a link from another
 * page, a shared link), the outgoing deck goes to "Recent decks" (lib/recent-decks.ts), listed under Start
 * over and in the empty builder, one click to restore. A deck someone edited stays there as they edit it (one
 * entry, updated), and replacing it says so above the list, with a Restore button. A shared link that came
 * through cut (lib/builder.ts readLink) says so too, and isn't saved over the last deck until it is edited.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALT_COST,
  addCopies,
  barSummary,
  baseParams,
  decodeState,
  encodeState,
  keyCardsSearch,
  moveBoard,
  pastedLines,
  readLink,
  type ArchData,
  type Base,
  type BuildState,
  type CardData,
  type Line,
} from "@/lib/builder";
import { nameKey } from "@/lib/card-names";
import { isRawKey, rawKey, type Board } from "@/lib/cards";
import type { Currency } from "@/lib/currency";
import type { GameFormat } from "@/lib/formats";
import type { CardHit } from "@/lib/search";
import { deckStats } from "@/lib/deck-stats";
import { manaOdds } from "@/lib/mana-odds";
import { readText, writeText } from "@/lib/storage";
import { ago, readRecent, rememberDeck, type RecentDeck } from "@/lib/recent-decks";
import { deleteDeck, exportDecks, freeName, importDecks, newDeckId, readSaved, renameDeck, upsertDeck, writeSaved, type SavedDeck } from "@/lib/saved-decks";
import { formatLabel } from "@/lib/formats";
import { ownedFor, ownedIndex } from "@/lib/still-to-pay";
import type { SeedData } from "@/lib/builder-advice";
import MyCardsButton from "@/components/collection/MyCardsButton";
import { mergeOwnedBackup, ownedCount, ownedToCollection, readOwnedStore, toggleOwnedKey, useOwnedStore } from "@/components/collection/useOwnedCards";
import CardSearch from "./CardSearch";
import Checks from "./Checks";
import ChecksTabs, { readTab, TAB_KEY, type Tab } from "./ChecksTabs";
import ManaPanel from "./ManaPanel";
import Suggestions, { suggestionCount } from "./Suggestions";
import UndoToast, { type Removal } from "./UndoToast";
import DeckStats from "./DeckStats";
import StartOver, { RecentDecks } from "./StartOver";
import MyDecks, { MY_DECKS_ID, SaveForm } from "./MyDecks";
import DeckList from "./DeckList";
import PhoneBar, { openTools } from "./PhoneBar";
import SampleHand from "./SampleHand";
import SeedIdeas from "./SeedIdeas";
import { useAdvice } from "./useAdvice";
import { useChecks } from "./useChecks";
import { useMedia } from "./useMedia";
import { useRuleSet } from "./useRuleSet";
import { useStickyRail } from "./useStickyRail";
import Section from "@/components/ui/Section";
import { Arrow } from "@/components/ui/Glyph";
import { inFormat } from "@/lib/routes";
import { rememberGroups, tableHref } from "@/lib/table-view";
import { buildCardsUrl, buildDataUrl, buildSeedUrl } from "@/lib/build-api";
import { useJsonAt } from "./useJsonAt";

export interface Initial {
  base: Base;
  deck: number | null;
  label: string; // where the list comes from ("Kai's Burn, Some Event")
  origin?: string; // the line above the list, when not "A copy of <label>."
  seed?: string; // a blank start from this card (/build?card=…): its ideas stay on offer
  lines: Line[];
  cards: CardData[];
}

export interface Arch {
  slug: string;
  name: string;
  decks?: number; // decks in the format's default range (the picker puts the most played first)
}

const IMAGES_KEY = "build:images";
const TURN_KEY = "build:turn"; // the Mana tab's "on the draw" ("1"), per visitor

/** How long a row at 0 copies stays (ms) once nothing points at it: long enough for a double click to land where the first did. */
const SETTLE_MS = 1500;
/** The row's id in the list (DeckList.tsx rowId), to ask whether the pointer or focus is still on it. */
const rowId = (l: { board: Board; key: string }) => `row-${l.board}-${l.key}`;
/**
 * A row at 0 copies the visitor is still on: under a mouse pointer (touch screens' :hover sticks, so not there) or
 * holding keyboard focus (:focus-visible: a clicked button keeps focus too, and the row would never go).
 */
function rowBusy(l: Line): boolean {
  const el = document.getElementById(rowId(l));
  if (!el) return false;
  return el.matches(":has(:focus-visible)") || (window.matchMedia("(hover: hover)").matches && el.matches(":hover"));
}
const lastKey = (f: GameFormat) => `build:last:${f}`;
/** Which saved deck (My decks) the last deck here is, so a reload still knows it: "Save changes", not a new deck. */
const savedLinkKey = (f: GameFormat) => `build:saved-link:${f}`;

/** The deck in this browser as Recent decks knows it: `loaded` its fragment when it opened, `saved` the last one listed. */
interface Current {
  id: string;
  loaded: string;
  saved: string;
  edited: boolean;
  cut: boolean; // from a cut link: not saved over the last deck until edited
}

/** The time now, from outside render code: the save handlers stamp decks with it. */
const nowMs = () => Date.now();
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A stored or linked fragment as this version writes it ("" without a deck), so the same deck compares equal. */
const normal = (hash: string) => {
  const s = decodeState(hash);
  return s && s.lines.length ? encodeState(s) : "";
};
const copies = (lines: { board: Board; qty: number }[], b: Board) => lines.reduce((a, l) => a + (l.board === b ? l.qty : 0), 0);

export default function Builder({
  initial,
  format,
  formatName,
  currency,
  ce,
  archetypes,
  lastMonth,
}: {
  initial: Initial | null;
  format: GameFormat;
  formatName: string;
  currency: Currency;
  ce: boolean | null;
  archetypes: Arch[];
  lastMonth: string;
}) {
  const [lines, setLines] = useState<Line[]>(initial?.lines ?? []);
  const [base, setBase] = useState<Base>(initial?.base ?? { arch: null });
  const [deck, setDeck] = useState<number | null>(initial?.deck ?? null);
  const [origin, setOrigin] = useState<string | null>(initial ? (initial.origin ?? `A copy of ${initial.label}.`) : null);
  const [seed, setSeed] = useState<string | null>(initial?.seed ?? null);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [cards, setCards] = useState<Record<string, CardData>>(() => Object.fromEntries((initial?.cards ?? []).map((c) => [c.key, c])));
  // Read names this format's cards lack but the other format's have (nameKey → name there): "not legal", not a typo.
  const [elsewhere, setElsewhere] = useState<Record<string, string>>({});
  // "ready": the lines are known (from the server, the fragment or this browser); "empty": nothing to edit yet.
  const [phase, setPhase] = useState<"reading" | "ready" | "empty">(initial ? "ready" : "reading");
  const ownedStore = useOwnedStore();
  const owned = useMemo(() => {
    const set = new Set<string>(ownedStore?.ticked ?? []);
    if (ownedStore) {
      const idx = ownedIndex(ownedToCollection(ownedStore));
      if (idx.names.size > 0) {
        const neededByKey = new Map<string, { name: string; qty: number }>();
        for (const l of lines) {
          if (l.qty <= 0) continue;
          const prev = neededByKey.get(l.key);
          if (prev) prev.qty += l.qty;
          else neededByKey.set(l.key, { name: l.name, qty: l.qty });
        }
        const rows = [...neededByKey.entries()].map(([key, v]) => ({ key, name: v.name, basic: false }));
        const have = ownedFor(idx, rows);
        for (const [key, v] of neededByKey) {
          if ((have.get(key) ?? 0) >= v.qty) set.add(key);
        }
      }
    }
    return set;
  }, [ownedStore, lines]);
  const [history, setHistory] = useState<{ lines: Line[]; label: string }[]>([]);
  const [said, setSaid] = useState("");
  // The sideboard shows open: a copied list comes with its 15, and folded it read as missing. It can still be folded.
  const [sideOpen, setSideOpen] = useState(true);
  const [images, setImages] = useState(false);
  const focusAfter = useRef<string | null>(null);
  // The row a move just emptied ("moved to the sideboard" in its place), for as long as `lines` is the move's own
  // result: the next edit or an undo makes a new array, and the note goes.
  const [moved, setMoved] = useState<{ key: string; from: Board; lines: Line[] } | null>(null);
  // The last card taken out of the list, for the Undo notice (UndoToast.tsx); a run of "−" on one card counts from
  // its first copy, so "Removed 4 Lightning Bolt" puts all four back.
  const [removal, setRemoval] = useState<Removal | null>(null);
  const streak = useRef<{ key: string; board: Board; from: number } | null>(null);
  // The panel's tab (ChecksTabs.tsx), one for the rail and the phone sheet; the Mana tab's turn order.
  const [tab, setTabState] = useState<Tab>("mana");
  const [onDraw, setOnDraw] = useState(false);
  const path = inFormat("/build", format);
  // Recent decks (lib/recent-decks.ts), with the time they were read at for "edited 5 min ago"; the deck on screen
  // (`current`, its id also in state to leave it out of the list); the deck a load just replaced; a cut link's count.
  const [recent, setRecent] = useState<{ list: RecentDeck[]; now: number }>({ list: [], now: 0 });
  const current = useRef<Current | null>(null);
  const [currentId, setCurrentId] = useState("");
  const [replaced, setReplaced] = useState<RecentDeck | null>(null);
  const [cutCount, setCutCount] = useState<number | null>(null);
  const showRecent = (list: RecentDeck[]) => setRecent({ list, now: Date.now() });
  // My decks (lib/saved-decks.ts): every saved deck of this browser, the one on screen (null: not a saved deck),
  // the name form ("new": a first save, "copy": save as a new deck), and the last import/export/storage message.
  const [saved, setSaved] = useState<{ list: SavedDeck[]; now: number }>({ list: [], now: 0 });
  // Opened as /build#my-decks (the menu's My decks): the fold opens and comes into view. Read before the deck's
  // own fragment replaces it.
  const [myDecksFocus, setMyDecksFocus] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [naming, setNaming] = useState<"new" | "copy" | null>(null);
  const [myMsg, setMyMsg] = useState("");
  const showSaved = (list: SavedDeck[]) => setSaved({ list, now: Date.now() });

  /** A recent-decks entry for a fragment: its archetype's name, else where it started. */
  const entryOf = (hash: string, id: string, edited: boolean): RecentDeck | null => {
    const s = decodeState(hash);
    if (!s || !s.lines.length) return null;
    const label = archetypes.find((a) => a.slug === s.arch)?.name ?? (s.seed ? `From ${s.seed}` : "Deck");
    return { id, hash, label, main: copies(s.lines, "main"), side: copies(s.lines, "side"), at: Date.now(), edited };
  };

  const learn = useCallback((list: CardData[]) => {
    if (!list.length) return;
    setCards((prev) => {
      const next = { ...prev };
      for (const c of list) next[c.key] = { ...next[c.key], ...c };
      return next;
    });
  }, []);

  // What the builder learns of cards' types, for the table view offline (lib/table-view.ts).
  useEffect(() => rememberGroups(Object.values(cards)), [cards]);

  /** Puts a decoded deck on screen: its names looked up as cards (one request), then lines and base set together. */
  const adopt = (state: BuildState, originText: string | null) => {
    fetch(buildCardsUrl({ n: state.lines.map((l) => l.name) }, { format, currency, ce }))
      .then((r) => (r.ok ? r.json() : { cards: [] }))
      .catch(() => ({ cards: [] }))
      .then(({ cards: found, elsewhere: there }: { cards: CardData[]; elsewhere?: Record<string, string> }) => {
        const byName = new Map<string, CardData>();
        for (const c of found) {
          byName.set(nameKey(c.name), c);
          const half = c.name.split(" // ")[0];
          if (!byName.has(nameKey(half))) byName.set(nameKey(half), c);
        }
        learn(found);
        if (there && Object.keys(there).length) setElsewhere((prev) => ({ ...prev, ...there }));
        setBase(state);
        setDeck(state.deck);
        setSeed(state.seed ?? null);
        setOrigin(originText);
        setLines(
          state.lines.map((l) => {
            const c = byName.get(nameKey(l.name));
            return {
              key: c?.key ?? rawKey(l.name),
              name: c?.name ?? l.name,
              board: l.board,
              qty: l.qty,
            };
          }),
        );
        setPhase("ready");
      });
  };

  // Start: the fragment (a shared link, or a reload) wins over the server's copy; with neither, the last deck edited in this browser.
  // When what opens is another deck than the last one here, that one goes to Recent decks first.
  useEffect(() => {
    // In a function: the state is set once from what only the browser knows (fragment, storage), not on every render.
    const start = () => {
      setImages(readText(IMAGES_KEY) === "1");
      setTabState(readTab());
      setOnDraw(readText(TURN_KEY) === "1");
      if (window.location.hash === `#${MY_DECKS_ID}`) setMyDecksFocus(true);
      const link = readLink(window.location.hash);
      const offlineOtherFormat = Boolean(link && link.state.format !== format && typeof navigator !== "undefined" && !navigator.onLine);
      if (link && link.state.format !== format && !offlineOtherFormat) {
        // A deck of the other format: open the page in that format, fragment kept (only while online so offline never loops).
        window.location.replace(`/build?format=${link.state.format}${window.location.hash}`);
        return;
      }
      const last = normal(readText(lastKey(format)));
      const fromStorage = !link && !initial && !!last;
      const st = link?.state ?? (fromStorage ? decodeState(last) : null);
      const incoming = st
        ? normal(encodeState(st))
        : initial
          ? encodeState({ ...initial.base, format, deck: initial.deck, seed: initial.seed ?? null, lines: initial.lines })
          : "";
      let list = readRecent(format);
      const same = list.find((e) => e.hash === last);
      if (last && incoming && incoming !== last && !offlineOtherFormat) {
        // Another deck replaces this browser's: keep it (an edited one is listed already) and say so when it was worked on.
        const out = same ?? entryOf(last, newId(), false);
        if (!same && out) list = rememberDeck(format, out);
        if (out && (same?.edited || link?.cut)) setReplaced(out);
      }
      const id = incoming && incoming === last ? (same?.id ?? newId()) : newId();
      current.current = {
        id,
        loaded: incoming,
        saved: incoming === last && same ? last : "",
        edited: !!same?.edited && incoming === last,
        cut: !!link?.cut || offlineOtherFormat,
      };
      setCurrentId(id);
      showRecent(list);
      const savedList = readSaved();
      showSaved(savedList);
      const linked = readText(savedLinkKey(format));
      // The saved deck stays linked only while the same deck carries on here (a reload, a currency switch).
      if (linked && incoming && incoming === last && savedList.some((d) => d.id === linked)) setSavedId(linked);
      else writeText(savedLinkKey(format), "");
      if (link?.cut) setCutCount(copies(link.state.lines, "main") + copies(link.state.lines, "side"));
      if (!st || !st.lines.length) {
        if (!initial) setPhase("empty");
        return;
      }
      adopt(
        st,
        offlineOtherFormat
          ? `You're offline: showing this ${formatLabel(link!.state.format)} list here until you reconnect.`
          : fromStorage
            ? "Your last deck in this browser."
            : null,
      );
    };
    start();
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clicking the footer/menu "#my-decks" link while already on /build opens My decks and scrolls it into view.
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== `#${MY_DECKS_ID}`) return;
      setMyDecksFocus(true);
      const el = document.getElementById(MY_DECKS_ID);
      if (el instanceof HTMLDetailsElement) el.open = true;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Keep the URL and this browser up to date: the fragment, no reload, no history entry per click. An edited deck's
  // Recent decks entry follows it. A cut link stays as it came (its fragment and the last deck here untouched) until edited.
  useEffect(() => {
    const cur = current.current;
    if (phase !== "ready" || !cur) return;
    const h = encodeState({ ...base, format, deck, seed, lines });
    if (cur.cut && h === cur.loaded) return;
    window.history.replaceState(window.history.state, "", `${path}#${h}`);
    writeText(lastKey(format), h); // private mode or storage full: the link still holds the deck
    if (h !== cur.loaded) cur.edited = true;
    if (cur.edited && h !== cur.saved) {
      const e = entryOf(h, cur.id, true);
      if (e) showRecent(rememberDeck(format, e));
      cur.saved = h;
    }
    // entryOf reads only `archetypes`, a prop that doesn't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, base, deck, seed, lines, format, path]);

  /** Recent decks' one-click restore: the deck on screen is kept there in its place, then the entry opens here. */
  const restore = (e: RecentDeck, originText = `Your ${e.label} deck, from Recent decks.`) => {
    const st = decodeState(e.hash);
    if (!st) return;
    const cur = current.current;
    const h = phase === "ready" ? normal(encodeState({ ...base, format, deck, seed, lines })) : "";
    const out = h && cur ? entryOf(h, cur.id, cur.edited) : null;
    // An edited deck is listed already; one only looked at is listed now, so the swap can go both ways.
    const list = out && (!cur?.edited || h !== cur.saved) ? rememberDeck(format, out) : readRecent(format);
    showRecent(list);
    setReplaced(out && cur?.edited ? out : null);
    setCutCount(null);
    setHistory([]);
    current.current = { id: e.id, loaded: e.hash, saved: e.hash, edited: e.edited, cut: false };
    setCurrentId(e.id);
    setSaid(`Opened ${e.label}: ${e.main} + ${e.side}.`);
    setSavedLink(null);
    adopt(st, originText);
  };

  /** "Paste a list" (StartOver): the pasted deck opens here like a restored one, the deck on screen kept in Recent decks. */
  const openPasted = (text: string): string | null => {
    const p = pastedLines(text);
    if (!p.lines.length) return "No cards read: one card a line, like “4 Lightning Bolt”.";
    const st: BuildState = { ...base, format, deck: null, seed: null, lines: p.lines };
    const notes = [
      p.cut ? `Only the first ${p.lines.length} lines were read.` : "",
      p.skipped.length ? `Lines not read as a card: ${p.skipped.slice(0, 3).map((x) => `“${x}”`).join(", ")}.` : "",
    ];
    restore(
      { id: newId(), hash: encodeState(st), label: "Pasted list", main: copies(p.lines, "main"), side: copies(p.lines, "side"), at: nowMs(), edited: false },
      [`A pasted list.${base.arch ? "" : " Pick the archetype to compare it with under Checks."}`, ...notes].filter(Boolean).join(" "),
    );
    window.scrollTo({ top: 0 });
    return null;
  };

  // --- My decks ---------------------------------------------------------------------------------
  /** The saved deck on screen, kept across reloads (savedLinkKey). */
  const setSavedLink = (id: string | null) => {
    setSavedId(id);
    writeText(savedLinkKey(format), id ?? "");
  };
  const savedDeck = saved.list.find((d) => d.id === savedId) ?? null;
  const hereHash = phase === "ready" ? normal(encodeState({ ...base, format, deck, seed, lines })) : "";
  const dirty = !!savedDeck && !!hereHash && normal(savedDeck.hash) !== hereHash;
  const defaultName = () => {
    const arch = archetypes.find((a) => a.slug === base.arch)?.name;
    return freeName(readSaved(), format, savedDeck && naming === "copy" ? savedDeck.name : arch ?? (seed ? `From ${seed}` : "My deck"));
  };
  /** Writes the list; when the browser refuses, nothing changed and the message says why. */
  const keep = (list: SavedDeck[], ok: string): boolean => {
    if (!writeSaved(list)) {
      setMyMsg("This browser didn't let the site save (a private window, blocked or full storage). Copy the link instead.");
      setSaid("Not saved: this browser refused storage.");
      return false;
    }
    showSaved(list);
    setMyMsg("");
    setSaid(ok);
    return true;
  };
  const counts = () => ({ main: copies(lines, "main"), side: copies(lines, "side") });
  /** A first save, or "save as new": a new entry under `name`, linked to the deck on screen. */
  const saveNew = (name: string) => {
    if (!hereHash) return;
    const d: SavedDeck = { id: newDeckId(), name, format, hash: hereHash, ...counts(), savedAt: nowMs() };
    const list = upsertDeck(readSaved(), d);
    const stored = list.find((x) => x.id === d.id);
    if (stored && keep(list, `Saved as ${stored.name} in My decks, in this browser.`)) {
      setSavedLink(d.id);
      setNaming(null);
    }
  };
  const saveChanges = () => {
    if (!savedDeck || !hereHash) return;
    keep(upsertDeck(readSaved(), { ...savedDeck, hash: hereHash, ...counts(), savedAt: nowMs() }), `Saved changes to ${savedDeck.name}.`);
  };
  const openSaved = (d: SavedDeck) => {
    if (d.id === savedId && !dirty) return;
    restore({ id: `saved-${d.id}`, hash: d.hash, label: d.name, main: d.main, side: d.side, at: d.savedAt, edited: false }, `${d.name}, from My decks.`);
    setSavedLink(d.id);
    window.scrollTo({ top: 0 });
  };
  const renameSaved = (id: string, name: string) => keep(renameDeck(readSaved(), id, name, nowMs()), "Renamed.");
  const deleteSaved = (id: string) => {
    const d = saved.list.find((x) => x.id === id);
    if (!keep(deleteDeck(readSaved(), id), `Deleted ${d?.name ?? "the deck"} from My decks.`)) return;
    if (id === savedId) setSavedLink(null);
  };
  const exportSaved = () => {
    const all = readSaved();
    const store = readOwnedStore();
    const nOwned = ownedCount(store);
    const extra = nOwned > 0 ? { owned: store } : {};
    const url = URL.createObjectURL(new Blob([exportDecks(all, Date.now(), extra)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `oldframemeta-decks-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const ownedNote = nOwned > 0 ? ` and ${nOwned} owned ${nOwned === 1 ? "card" : "cards"}` : "";
    setMyMsg(`Exported ${all.length} ${all.length === 1 ? "deck" : "decks"}${ownedNote}. Import the file in another browser to bring them there.`);
  };
  const importSaved = (f: File) => {
    f.text()
      .then((text) => {
        const before = readSaved();
        const r = importDecks(text, before);
        if (r.error) return setMyMsg(r.error);
        const skipped = r.skipped ? `, ${r.skipped} already here or unreadable` : "";
        if (r.added || r.list !== before) {
          if (!keep(r.list, "Imported.")) return;
        }
        let ownedAdded = 0;
        try {
          const parsed = JSON.parse(text) as { owned?: unknown };
          if (parsed && "owned" in parsed && parsed.owned !== undefined) {
            const res = mergeOwnedBackup(parsed.owned);
            if (!res.ok) {
              setMyMsg("Decks imported, but this browser didn't let the site save owned cards.");
              return;
            }
            ownedAdded = res.added;
          }
        } catch {
          // Already validated as JSON by importDecks.
        }
        const ownedNote = ownedAdded > 0 ? ` and ${ownedAdded} owned ${ownedAdded === 1 ? "card" : "cards"}` : "";
        setMyMsg(`Imported ${r.added} ${r.added === 1 ? "deck" : "decks"}${ownedNote}${skipped}.`);
      })
      .catch(() => setMyMsg("Couldn't read that file."));
  };

  // The archetype's numbers for the base (cacheable JSON); refetched when the base changes.
  // Kept with the URL it answers, so a change of base shows "reading" until its own answer comes.
  // Each answer's cards join the known ones (learn is stable, so this is too).
  const learnFrom = useCallback((d: { cards: CardData[] }) => learn(d.cards), [learn]);
  const url = base.arch ? buildDataUrl(base, { format, currency, ce }) : null;
  const { data, state: dataState } = useJsonAt<ArchData>(url, learnFrom);

  // Focus the row a move sent to the other board (it is a new element there).
  useEffect(() => {
    if (!focusAfter.current) return;
    const el = document.getElementById(focusAfter.current);
    focusAfter.current = null;
    el?.focus();
  });

  const cardMap = useMemo(() => new Map(Object.entries(cards)), [cards]);
  const elsewhereMap = useMemo(() => new Map(Object.entries(elsewhere)), [elsewhere]);

  // A list started from one card: its ideas (cacheable JSON, lib/builder-queries.ts seedData), by the card's oracle id.
  const seedCard = seed ? [...cardMap.values()].find((c) => nameKey(c.name) === nameKey(seed) && !isRawKey(c.key)) : undefined;
  const seedUrl = seedCard ? buildSeedUrl(seedCard.key, base, { format, currency, ce }) : null;
  const { data: seedData, state: seedState } = useJsonAt<SeedData>(seedUrl, learnFrom);

  const edit = (next: Line[], label: string, announce: string, keepStreak = false) => {
    if (!keepStreak) streak.current = null;
    setRemoval(null);
    setHistory((h) => [...h.slice(-49), { lines, label }]);
    setLines(next);
    setSaid(announce);
    setReplaced(null); // the notice of a replaced deck lasts until the next edit (the deck stays in Recent decks)
  };

  const boardWord = (b: Board) => (b === "main" ? "main deck" : "sideboard");
  const qtyOf = (key: string, board: Board) => lines.find((l) => l.key === key && l.board === board)?.qty ?? 0;

  const change = (card: { key: string; name: string }, board: Board, delta: number) => {
    const now = qtyOf(card.key, board);
    const after = Math.max(0, now + delta);
    if (after === now) return;
    if (board === "side" && delta > 0) setSideOpen(true);
    const verb = delta > 0 ? `Added ${delta === 1 ? "one" : delta}` : `Removed ${delta === -1 ? "one" : -delta}`;
    const s = streak.current;
    const run = delta < 0 && s?.key === card.key && s.board === board ? s : delta < 0 ? { key: card.key, board, from: now } : null;
    edit(addCopies(lines, card, board, delta), `${verb.toLowerCase()} ${card.name}`, `${verb} ${card.name}: ${after} in the ${boardWord(board)}.`, !!run);
    streak.current = run;
    // Out of the list: the row goes once the pointer leaves it, and the notice offers the copies back.
    if (run && after === 0) setRemoval({ key: card.key, name: card.name, board, qty: run.from });
  };
  /** The notice's Undo: the copies the run of removals took, back in one step. */
  const putBack = (r: Removal) => {
    edit(addCopies(lines, r, r.board, r.qty), `put back ${r.name}`, `Put back ${r.qty} ${r.name} in the ${boardWord(r.board)}.`);
  };

  // Rows at 0 copies (a removal, a move) leave the list once the visitor is off them: a short wait, longer while the
  // pointer or focus is still on one. Not an edit: no undo step (the line meant nothing), the deck is the same.
  const settle = useCallback(() => {
    setLines((ls) => {
      if (!ls.some((l) => !l.qty)) return ls;
      const keep = ls.filter((l) => l.qty > 0 || rowBusy(l));
      return keep.length === ls.length ? ls : keep;
    });
  }, []);
  useEffect(() => {
    if (!lines.some((l) => !l.qty)) return;
    const t = window.setInterval(settle, SETTLE_MS);
    return () => window.clearInterval(t);
  }, [lines, settle]);

  const pickTab = (t: Tab) => {
    setTabState(t);
    writeText(TAB_KEY, t);
  };
  /** A link to a tab from the list (a group's hint): the tab, and on screens without the rail the sheet opened on it. */
  const showTab = (t: Tab) => {
    pickTab(t);
    openTools();
  };
  const pickTurn = (draw: boolean) => {
    setOnDraw(draw);
    writeText(TURN_KEY, draw ? "1" : "");
  };

  const move = (key: string, from: Board, keyboard = false) => {
    const l = lines.find((x) => x.key === key && x.board === from);
    if (!l || !l.qty) return;
    const to: Board = from === "main" ? "side" : "main";
    if (to === "side") setSideOpen(true);
    // From the keyboard, focus follows the card to its new row. Not on a click: focus would scroll the page and put
    // another card's move button under the pointer for a second click.
    if (keyboard) focusAfter.current = `move-${to}-${key}`;
    const next = moveBoard(lines, key, from);
    setMoved({ key, from, lines: next });
    edit(next, `moved ${l.name} to the ${boardWord(to)}`, `Moved ${l.qty} ${l.name} to the ${boardWord(to)}.`);
  };

  const undo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setLines(last.lines);
    setSaid(`Undone: ${last.label}.`);
    setReplaced(null);
    setRemoval(null);
    streak.current = null;
  };

  const toggleOwned = (key: string, name: string) => {
    const res = toggleOwnedKey(key, name, owned.has(key));
    if (!res.ok) {
      setSaid("Not saved: this browser refused storage.");
      return;
    }
    setSaid(res.owned ? `${name}: ticked as owned.` : `${name}: not ticked as owned.`);
  };

  /** A card from the search: added at once with what the search knows, its price and details looked up. */
  const addHit = (hit: CardHit, board: Board) => {
    if (!cardMap.has(hit.oracle_id)) {
      const use = hit.formats.find((f) => f.format === format);
      learn([
        {
          key: hit.oracle_id,
          name: hit.name,
          type_line: hit.type_line,
          mana_cost: hit.mana_cost,
          cmc: null,
          price: null,
          product_id: null,
          image: null,
          thumb: hit.image_small,
          legality: use?.legality ?? "not_legal",
        },
      ]);
      fetch(buildCardsUrl({ id: [hit.oracle_id] }, { format, currency, ce }))
        .then((r) => (r.ok ? r.json() : { cards: [] }))
        .then(({ cards: found }: { cards: CardData[] }) => learn(found))
        .catch(() => null);
    }
    change({ key: hit.oracle_id, name: hit.name }, board, 1);
  };

  const setArch = (slug: string) => setBase((b) => ({ ...b, arch: slug || null }));
  const setMonths = (n: number) => {
    const [y, m] = lastMonth.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - n, 1));
    setBase((b) => ({
      ...b,
      from: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      to: lastMonth,
    }));
  };

  /** A cheaper swap: the same number of copies of `to` in place of `from`, one undo step. */
  const swap = (from: { key: string; name: string }, to: { key: string; name: string }, qty: number) =>
    edit(
      addCopies(addCopies(lines, from, "main", -qty), to, "main", qty),
      `swapped ${from.name} for ${to.name}`,
      `Swapped ${qty} ${from.name} for ${qty} ${to.name}.`,
    );
  const dismiss = (key: string, name: string) => {
    setDismissed((d) => new Set([...d, key]));
    setSaid(`${name}: hidden from the flex slots.`);
  };

  const showImages = (on: boolean) => {
    setImages(on);
    writeText(IMAGES_KEY, on ? "1" : "");
  };

  // Old School: one rule-set choice for both copies of the checks (rail and phone sheet), the header's CE/IE for its price.
  const ruleset = useRuleSet(format === "oldschool", lines, base.rules, ce ?? false);
  const checks = useChecks(lines, data, cardMap, owned, formatName, ruleset, elsewhereMap);
  const stats = useMemo(() => deckStats(lines, cardMap), [lines, cardMap]);
  const odds = useMemo(() => manaOdds(lines, cardMap, onDraw, ALT_COST), [lines, cardMap, onDraw]);
  // "Decks playing these cards": the list's key cards in the deck search (lib/builder.ts keyCardsSearch).
  const keyCards = useMemo(() => keyCardsSearch(lines, cardMap, format), [lines, cardMap, format]);
  const advice = useAdvice(lines, data, cardMap, dismissed, owned);
  // Under the sticky site header (60 px) with a little air; taller than the window, it scrolls with the page.
  const { ref: railRef, top: railTop } = useStickyRail<HTMLElement>(76);
  // From 768 px each column of the list has its own search (DeckList.tsx); phones keep one, with a board toggle.
  const wide = useMedia("(min-width: 768px)");

  const otherFormat: GameFormat = format === "oldschool" ? "premodern" : "oldschool";
  const myDecks = (open = false) => (
    <MyDecks
      list={saved.list.filter((d) => d.format === format)}
      other={{ count: saved.list.filter((d) => d.format === otherFormat).length, name: formatLabel(otherFormat), href: `/build?format=${otherFormat}` }}
      current={savedId}
      dirty={dirty}
      now={saved.now}
      open={open}
      focus={myDecksFocus}
      message={myMsg}
      onOpen={openSaved}
      onRename={renameSaved}
      onDelete={deleteSaved}
      onExport={exportSaved}
      onImport={importSaved}
    />
  );
  const recentList = <RecentDecks list={recent.list.filter((e) => e.id !== currentId)} now={recent.now} onRestore={restore} />;
  const cutNote = cutCount !== null && (
    <p className="mb-3 border-l-2 border-down bg-down-bg px-3 py-2 text-[15px] text-ink" role="alert">
      This link looks cut off: {cutCount} {cutCount === 1 ? "card" : "cards"} came through. Ask for the link again.
    </p>
  );

  if (phase === "empty") {
    return (
      <div className="panel mt-8 max-w-3xl pt-3">
        {cutNote}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[24px] leading-[1.2]">Start from a list</h2>
          <MyCardsButton size="xs" />
        </div>
        <p className="mt-2 text-[15px] text-ink-2">
          Use <b>Open in builder</b> on an archetype&apos;s page or any deck page. Or start here:
        </p>
        <div className="mt-3">
          <StartOver archetypes={archetypes} current={base.arch} format={format} params={baseParams(base)} recent={recentList} onPaste={openPasted} open />
        </div>
        {myDecks(true)}
      </div>
    );
  }

  const shareUrl =
    typeof window === "undefined" || phase !== "ready"
      ? ""
      : `${window.location.origin}${path}#${encodeState({ ...base, format, deck, seed, lines })}`;
  const adviceCtx = {
    data,
    lines,
    cards: cardMap,
    currency,
    format,
    dismissed: dismissed.size,
    onAdd: change,
    onSwap: swap,
    onDismiss: dismiss,
    onRestore: () => setDismissed(new Set()),
  };
  const checksPanel = (
    <Checks
      checks={checks}
      ctx={{
        data,
        dataState,
        base,
        archetypes,
        lastMonth,
        lines,
        cards: cardMap,
        owned,
        currency,
        format,
        shareUrl,
        ruleset,
        onArch: setArch,
        onMonths: setMonths,
        onIdeas: () => showTab("ideas"),
      }}
    />
  );
  // While a stored deck is re-read (a reload, a currency switch: its names looked up as cards), nothing reads as an empty deck.
  const reading = phase === "reading";
  const summary = reading
    ? { counts: [{ long: "Reading the list…", short: "Reading…" }], prices: [], status: null, label: "reading the list" }
    : barSummary({
        counts: checks.counts,
        problems: checks.problems,
        notes: checks.notes,
        price: checks.price,
        anyOwned: checks.owned.owned > 0,
        currency,
        lands: odds ? { lands: odds.lands, turn3: odds.drops[2].p } : null,
      });
  // The panel's three tabs (ChecksTabs.tsx): Mana (the odds and the list's numbers), Checks, Suggestions.
  const ideas = suggestionCount(checks.staples, advice);
  const panel = reading ? (
    <p className="text-[15px] text-muted" role="status">
      Reading the list…
    </p>
  ) : (
    <ChecksTabs
      tab={tab}
      onTab={pickTab}
      ideas={data ? ideas : 0}
      mana={
        <>
          <ManaPanel odds={odds} onDraw={onDraw} onTurn={pickTurn} />
          <DeckStats stats={stats} lines={lines} cards={cardMap} avgCurve={data?.curve ?? null} />
        </>
      }
      suggestions={<Suggestions staples={checks.staples} advice={advice} ctx={adviceCtx} />}
    >
      {checksPanel}
    </ChecksTabs>
  );
  // Core cards the list leaves out, per group of the list: one line under the group, pointing at Suggestions.
  const missing = checks.staples && !checks.staples.thin ? checks.staples.missing : [];

  return (
    <div className="mt-3 pb-24 md:mt-6 md:pb-0">
      <p className="sr-only" aria-live="polite" role="status">
        {said}
      </p>
      {(origin || savedDeck) && (
        <p className="mb-2 text-[14px] text-ink-2" role="status">
          {savedDeck ? (
            <>
              In My decks as <b className="font-semibold text-ink">{savedDeck.name}</b>
              {dirty ? <span className="text-down"> · unsaved changes</span> : <span className="text-muted"> · saved {ago(savedDeck.savedAt, saved.now || savedDeck.savedAt)}</span>}
              <span className="text-muted"> · in this browser only</span>
            </>
          ) : (
            <span className="meta">{origin}</span>
          )}
        </p>
      )}
      {cutNote}
      {replaced && (
        <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-rule bg-sunken px-3 py-1.5 text-[15px] text-ink" role="status">
          <span>
            Replaced your {replaced.label} deck ({replaced.main} + {replaced.side}).
          </span>
          <button type="button" className="btn min-h-11 px-3 text-[14px] md:min-h-8" onClick={() => restore(replaced)}>
            Restore it
          </button>
          <button
            type="button"
            className="btn min-h-11 min-w-11 px-2 text-[14px] md:min-h-8 md:min-w-8"
            aria-label="Dismiss: the deck stays under Recent decks"
            onClick={() => setReplaced(null)}
          >
            ×
          </button>
        </p>
      )}
      {/* Start over and My decks: stacked on narrow screens, two steady columns from 1024 px (no jumpiness when opening). */}
      <div className="mb-3 grid grid-cols-1 items-start gap-2 lg:grid-cols-2 [&>details]:mb-0">
        <StartOver archetypes={archetypes} current={base.arch} format={format} params={baseParams(base)} recent={recentList} onPaste={openPasted} compact />
        {myDecks()}
      </div>
      <PhoneBar summary={summary}>{panel}</PhoneBar>
      <UndoToast removal={removal} onUndo={putBack} onDismiss={() => setRemoval(null)} />
      <div className="grid items-start gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Section
          id="deck-h"
          title="Your list"
          aside={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-2 md:gap-x-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[14px] text-ink-2">
                <input type="checkbox" checked={images} onChange={(e) => showImages(e.target.checked)} className="size-[18px] accent-[var(--ink)]" />
                <span className="max-md:hidden">Show card images</span>
                <span className="md:hidden">Images</span>
              </label>
              <MyCardsButton size="xs" className="min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px]" />
              {savedDeck ? (
                <>
                  <button
                    type="button"
                    onClick={saveChanges}
                    disabled={!dirty || reading}
                    className={`btn min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px] disabled:opacity-60 ${dirty ? "btn-primary" : ""}`}
                    title={`In My decks as ${savedDeck.name}, in this browser only`}
                  >
                    {dirty ? (
                      "Save changes"
                    ) : (
                      <>
                        Saved
                        <svg
                          aria-hidden="true"
                          focusable="false"
                          viewBox="0 0 16 16"
                          className="h-3.5 w-3.5 shrink-0"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M3.5 8.5l3 3 6-7" />
                        </svg>
                      </>
                    )}
                  </button>
                  <button type="button" onClick={() => setNaming("copy")} disabled={reading} className="btn min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px]">
                    Save as new
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setNaming("new")} disabled={reading} className="btn min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px] disabled:opacity-60" title="Keep it in My decks, in this browser">
                  Save deck
                </button>
              )}
              {hereHash && (
                <a className="btn min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px] whitespace-nowrap" href={tableHref(hereHash, savedDeck?.name)} title="This list in large type, to read at the table">
                  Table view
                </a>
              )}
              <button
                type="button"
                onClick={undo}
                disabled={!history.length}
                className="btn min-h-10 px-2.5 text-[13.5px] md:min-h-11 md:px-3 md:text-[14px] disabled:opacity-50"
                aria-label={history.length ? `Undo: ${history[history.length - 1].label}` : "Undo (nothing to undo)"}
              >
                Undo
              </button>
            </span>
          }
          className="min-w-0"
          titleClassName="max-md:sr-only"
          headClassName="flex flex-wrap items-baseline justify-between gap-2"
        >
          {naming && (
            <SaveForm key={naming} defaultName={defaultName()} label={naming === "copy" ? "Save as new" : "Save"} onSave={saveNew} onCancel={() => setNaming(null)} />
          )}
          {!wide && <CardSearch format={format} onAdd={addHit} />}
          {phase === "reading" ? (
            <p className="mt-4 text-[15px] text-muted" role="status">
              Reading the list…
            </p>
          ) : (
            <DeckList
              lines={lines}
              cards={cardMap}
              data={data}
              staples={checks.staples}
              missing={missing}
              tags={odds?.tags ?? null}
              onIdeas={() => showTab("ideas")}
              rowId={rowId}
              onSettle={() => window.setTimeout(settle, 50)}
              issues={checks.issues}
              owned={owned}
              currency={currency}
              format={format}
              images={images}
              search={(b) => <CardSearch format={format} board={b} onAdd={addHit} />}
              sideOpen={sideOpen}
              onSideToggle={setSideOpen}
              onChange={change}
              onMove={move}
              onOwned={toggleOwned}
              moved={moved?.lines === lines ? moved : null}
            />
          )}
          {phase === "ready" && keyCards && (
            <p className="mt-4 text-[14px] text-ink-2">
              <a className="link" href={keyCards.href}>
                Decks playing {keyCards.names.length > 1 ? `${keyCards.names.slice(0, -1).join(", ")} and ${keyCards.names[keyCards.names.length - 1]}` : keyCards.names[0]} <Arrow />
              </a>{" "}
              <span className="text-muted">(the deck search, main deck)</span>
            </p>
          )}
          {phase === "ready" && <SampleHand lines={lines} cards={cardMap} />}
          {seed && phase === "ready" && (
            <SeedIdeas
              name={seedCard?.name ?? seed}
              seed={seedData}
              state={seedCard ? seedState : "error"}
              arch={base.arch}
              lines={lines}
              cards={cardMap}
              format={format}
              onArch={setArch}
              onAdd={(c, n) => change(c, "main", n)}
              onHide={() => setSeed(null)}
            />
          )}
        </Section>
        <aside ref={railRef} style={{ top: railTop }} aria-label="Checks" className="hidden min-w-0 xl:sticky xl:block">
          {panel}
        </aside>
      </div>
    </div>
  );
}
