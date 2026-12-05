"use client";
/**
 * The player's owned cards in this browser (`build:owned` in localStorage), used across /build,
 * /budget, and /archetypes/[slug]. Auto-migrates any legacy `your-cards:collection` pasted list into
 * `build:owned` and clears the legacy key on migration, save, or clear so ghost deductions never linger.
 *
 *   const mine = useOwnedCards();   // OwnedIndex | null (null on server / hydration / empty)
 *   const store = useOwnedStore();  // StoredOwned | null (null on server / hydration)
 */
import { useEffect, useSyncExternalStore } from "react";
import { isRawKey, rawName } from "@/lib/cards";
import { MAX_QTY, parsePasted } from "@/lib/paste";
import { cardNameKey, ownedIndex, type Collection, type OwnedIndex } from "@/lib/still-to-pay";
import { readJSON, readText, remove, writeJSON, writeText } from "@/lib/storage";

/** Canonical localStorage key for owned cards (exact counts + builder "I own this" ticks). */
export const OWNED_KEY = "build:owned";
/** Legacy key from the removed Your cards page; absorbed into OWNED_KEY and cleared. */
export const LEGACY_COLLECTION_KEY = "your-cards:collection";
/** Same-tab broadcast event so /build, /budget, and /archetypes/[slug] update immediately. */
const OWNED_EVENT = "oldframemeta:owned-change";

export interface StoredOwned {
  v: 2;
  /** Exact copy counts keyed by display card name (case-insensitively unique via cardNameKey). */
  cards: Record<string, number>;
  /** Builder "I own this" card keys (oracle_id or raw:<name>), covering every copy of that card. */
  ticked: string[];
  /** Optional display names for builder-ticked keys, shown in My cards. */
  tickNames: Record<string, string>;
}

const EMPTY_OWNED: StoredOwned = { v: 2, cards: {}, ticked: [], tickNames: {} };

/** Merges (name, qty) into a map keyed by cardNameKey, keeping the higher copy count. */
function mergeCardEntry(byKey: Map<string, { name: string; qty: number }>, name: string, qty: number): "added" | "updated" | "same" {
  const clean = name.trim().slice(0, 141);
  const n = Math.min(MAX_QTY, Math.floor(qty));
  if (!clean || !Number.isFinite(n) || n < 1) return "same";
  const k = cardNameKey(clean);
  if (!k) return "same";
  const prev = byKey.get(k);
  if (!prev) {
    byKey.set(k, { name: clean, qty: n });
    return "added";
  }
  const next = Math.max(prev.qty, n);
  if (next === prev.qty) return "same";
  byKey.set(k, { name: prev.name, qty: next });
  return "updated";
}

function toCardMap(cards: Record<string, number>): Map<string, { name: string; qty: number }> {
  const map = new Map<string, { name: string; qty: number }>();
  for (const [name, qty] of Object.entries(cards)) {
    if (typeof qty === "number") mergeCardEntry(map, name, qty);
  }
  return map;
}

function fromCardMap(map: Map<string, { name: string; qty: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { name, qty } of [...map.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    out[name] = qty;
  }
  return out;
}

/** Normalizes any stored or backed-up owned-cards payload (v2 object, legacy string[], or Collection). */
export function parseStoredOwned(raw: unknown): StoredOwned {
  if (Array.isArray(raw)) {
    const ticked = [...new Set(raw.filter((x): x is string => typeof x === "string" && x.length > 0))];
    return { v: 2, cards: {}, ticked, tickNames: {} };
  }
  if (!raw || typeof raw !== "object") return { v: 2, cards: {}, ticked: [], tickNames: {} };
  const obj = raw as Record<string, unknown>;
  const map = new Map<string, { name: string; qty: number }>();
  if (obj.cards && typeof obj.cards === "object" && !Array.isArray(obj.cards)) {
    for (const [name, qty] of Object.entries(obj.cards as Record<string, unknown>)) {
      if (typeof qty === "number") mergeCardEntry(map, name, qty);
    }
  }
  if (typeof obj.list === "string" && obj.list.trim()) {
    for (const p of parsePasted(obj.list, "collection").cards) mergeCardEntry(map, p.name, p.qty);
  }
  const rawTicked = Array.isArray(obj.ticked) ? obj.ticked : Array.isArray(obj.owned) ? obj.owned : [];
  const ticked = [...new Set(rawTicked.filter((x): x is string => typeof x === "string" && x.length > 0))];
  const tickedSet = new Set(ticked);
  const tickNames: Record<string, string> = {};
  if (obj.tickNames && typeof obj.tickNames === "object" && !Array.isArray(obj.tickNames)) {
    for (const [k, v] of Object.entries(obj.tickNames as Record<string, unknown>)) {
      if (tickedSet.has(k) && typeof v === "string" && v.trim()) tickNames[k] = v.trim().slice(0, 141);
    }
  }
  return { v: 2, cards: fromCardMap(map), ticked, tickNames };
}

function mergeLegacyText(store: StoredOwned, legacyText: string): StoredOwned {
  if (!legacyText.trim()) return store;
  const parsed = parsePasted(legacyText, "collection");
  if (!parsed.cards.length) return store;
  const map = toCardMap(store.cards);
  for (const p of parsed.cards) mergeCardEntry(map, p.name, p.qty);
  return { ...store, cards: fromCardMap(map) };
}

/** Reads the unified owned store from localStorage, absorbing any legacy `your-cards:collection` text. */
export function readOwnedStore(): StoredOwned {
  const base = parseStoredOwned(readJSON<unknown>(OWNED_KEY, null));
  const legacy = readText(LEGACY_COLLECTION_KEY);
  return legacy ? mergeLegacyText(base, legacy) : base;
}

function broadcastOwned() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OWNED_EVENT));
}

/** Persists the owned store to `build:owned`, clears any legacy key, and broadcasts the change. */
export function writeOwnedStore(store: StoredOwned): boolean {
  const map = toCardMap(store.cards);
  const cards = fromCardMap(map);
  const ticked = [...new Set(store.ticked.filter((x) => typeof x === "string" && x.length > 0))];
  const tickedSet = new Set(ticked);
  const tickNames: Record<string, string> = {};
  for (const [k, v] of Object.entries(store.tickNames)) {
    if (tickedSet.has(k) && v.trim()) tickNames[k] = v.trim().slice(0, 141);
  }
  const isEmpty = Object.keys(cards).length === 0 && ticked.length === 0;
  const ok = isEmpty ? writeText(OWNED_KEY, "") : writeJSON(OWNED_KEY, { v: 2, cards, ticked, tickNames } satisfies StoredOwned);
  if (ok) remove(LEGACY_COLLECTION_KEY);
  broadcastOwned();
  return ok;
}

/** Removes all owned cards (both canonical and legacy keys) and broadcasts the change. */
export function clearOwnedStore(): boolean {
  const ok = writeText(OWNED_KEY, "");
  remove(LEGACY_COLLECTION_KEY);
  broadcastOwned();
  return ok;
}

/** Migrates legacy `your-cards:collection` into `build:owned` once on the client. */
export function migrateLegacyOwned(): void {
  const legacy = readText(LEGACY_COLLECTION_KEY);
  if (!legacy) return;
  const merged = readOwnedStore();
  writeOwnedStore(merged);
}

/** Converts a StoredOwned into the Collection shape expected by lib/still-to-pay.ts. */
export function ownedToCollection(store: StoredOwned): Collection {
  const list = Object.entries(store.cards)
    .filter(([, qty]) => qty > 0)
    .map(([name, qty]) => `${qty} ${name}`)
    .join("\n");
  return { list, owned: store.ticked };
}

/** Distinct cards tracked (named cards plus builder ticks not already covered by a named card). */
export function ownedCount(store: StoredOwned): number {
  const namedKeys = new Set(Object.keys(store.cards).map(cardNameKey));
  let extraTicks = 0;
  for (const k of store.ticked) {
    const label = store.tickNames[k] ?? (isRawKey(k) ? rawName(k) : null);
    if (!label || !namedKeys.has(cardNameKey(label))) extraTicks++;
  }
  return namedKeys.size + extraTicks;
}

/** Plain-text export of owned cards, alphabetical ("4 Swords to Plowshares\n…"). */
export function exportOwnedText(store: StoredOwned): string {
  const entries = new Map<string, { name: string; qty: number }>();
  for (const [name, qty] of Object.entries(store.cards)) {
    if (qty > 0) entries.set(cardNameKey(name), { name, qty });
  }
  for (const k of store.ticked) {
    const name = store.tickNames[k] ?? (isRawKey(k) ? rawName(k) : null);
    if (name && !entries.has(cardNameKey(name))) entries.set(cardNameKey(name), { name, qty: 4 });
  }
  return [...entries.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => `${e.qty} ${e.name}`)
    .join("\n");
}

/** Parses pasted card text with lib/paste.ts and merges into `build:owned` (keeping higher copy counts). */
export function mergePastedIntoOwned(text: string): { added: number; updated: number; skipped: string[]; ok: boolean } {
  const parsed = parsePasted(text, "collection");
  if (!parsed.cards.length) return { added: 0, updated: 0, skipped: parsed.skipped, ok: true };
  const store = readOwnedStore();
  const map = toCardMap(store.cards);
  let added = 0;
  let updated = 0;
  for (const p of parsed.cards) {
    const res = mergeCardEntry(map, p.name, p.qty);
    if (res === "added") added++;
    else if (res === "updated") updated++;
  }
  const ok = writeOwnedStore({ ...store, cards: fromCardMap(map) });
  return { added, updated, skipped: parsed.skipped, ok };
}

/** Sets a card's exact owned copy count (0 or less removes it). */
export function setOwnedCardQty(name: string, qty: number): boolean {
  const store = readOwnedStore();
  const map = toCardMap(store.cards);
  const k = cardNameKey(name);
  const n = Math.min(MAX_QTY, Math.floor(qty));
  if (n <= 0) map.delete(k);
  else map.set(k, { name: map.get(k)?.name ?? name.trim().slice(0, 141), qty: n });
  return writeOwnedStore({ ...store, cards: fromCardMap(map) });
}

/** Removes a single builder-ticked card key from `build:owned`. */
export function removeOwnedTick(key: string): boolean {
  const store = readOwnedStore();
  if (!store.ticked.includes(key)) return true;
  const tickNames = { ...store.tickNames };
  delete tickNames[key];
  return writeOwnedStore({ ...store, ticked: store.ticked.filter((k) => k !== key), tickNames });
}

/** Toggles a card's owned status from the deck builder's "I own this" checkbox. */
export function toggleOwnedKey(key: string, name?: string, currentlyOwned?: boolean): { owned: boolean; ok: boolean } {
  const store = readOwnedStore();
  const hasTick = store.ticked.includes(key);
  const shouldRemove = currentlyOwned ?? hasTick;
  if (shouldRemove) {
    const tickNames = { ...store.tickNames };
    delete tickNames[key];
    const map = toCardMap(store.cards);
    if (name) map.delete(cardNameKey(name));
    const ok = writeOwnedStore({ ...store, cards: fromCardMap(map), ticked: store.ticked.filter((k) => k !== key), tickNames });
    return { owned: false, ok };
  }
  const tickNames = { ...store.tickNames };
  if (name) tickNames[key] = name.trim().slice(0, 141);
  const ok = writeOwnedStore({ ...store, ticked: hasTick ? store.ticked : [...store.ticked, key], tickNames });
  return { owned: true, ok };
}

/** Merges an `owned` payload from a JSON backup file into `build:owned`. */
export function mergeOwnedBackup(rawOwned: unknown): { added: number; ok: boolean } {
  const incoming = parseStoredOwned(rawOwned);
  const current = readOwnedStore();
  const map = toCardMap(current.cards);
  let added = 0;
  let changed = false;
  for (const [name, qty] of Object.entries(incoming.cards)) {
    const res = mergeCardEntry(map, name, qty);
    if (res === "added") {
      added++;
      changed = true;
    } else if (res === "updated") {
      changed = true;
    }
  }
  const tickedSet = new Set(current.ticked);
  const tickNames = { ...current.tickNames };
  for (const k of incoming.ticked) {
    if (!tickedSet.has(k)) {
      tickedSet.add(k);
      added++;
      changed = true;
    }
    if (incoming.tickNames[k] && !tickNames[k]) {
      tickNames[k] = incoming.tickNames[k];
      changed = true;
    }
  }
  if (!changed) return { added: 0, ok: true };
  const ok = writeOwnedStore({ v: 2, cards: fromCardMap(map), ticked: [...tickedSet], tickNames });
  return { added, ok };
}

let cached: { raw: string; store: StoredOwned; idx: OwnedIndex | null } | null = null;

function readCached(): { store: StoredOwned; idx: OwnedIndex | null } {
  const raw = `${readText(OWNED_KEY)}\u0000${readText(LEGACY_COLLECTION_KEY)}`;
  if (cached?.raw === raw) return cached;
  if (raw === "\u0000") {
    cached = { raw, store: EMPTY_OWNED, idx: null };
    return cached;
  }
  const store = readOwnedStore();
  const idx = ownedIndex(ownedToCollection(store));
  cached = { raw, store, idx: idx.size > 0 ? idx : null };
  return cached;
}

const storeSnapshot = (): StoredOwned => readCached().store;
const indexSnapshot = (): OwnedIndex | null => readCached().idx;

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === OWNED_KEY || e.key === LEGACY_COLLECTION_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(OWNED_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(OWNED_EVENT, onChange);
  };
}

/** Reactive OwnedIndex for "€X more to finish" calculations; null on server, during hydration, or when empty. */
export function useOwnedCards(): OwnedIndex | null {
  useEffect(() => {
    migrateLegacyOwned();
  }, []);
  return useSyncExternalStore(subscribe, indexSnapshot, () => null);
}

/** Reactive raw owned-cards store for MyCardsDialog, MyCardsButton, and Builder; null on server / during hydration. */
export function useOwnedStore(): StoredOwned | null {
  useEffect(() => {
    migrateLegacyOwned();
  }, []);
  return useSyncExternalStore(subscribe, storeSnapshot, () => null);
}
