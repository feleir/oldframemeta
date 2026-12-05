// Browser storage that never throws: localStorage / sessionStorage refuse in a private window, with
// blocked site data or when full, and are missing on the server. Every read falls back and every
// write is dropped quietly, so a page works the same without storage (the choice just isn't kept).
// Tested in lib/__tests__/storage.test.ts.
//
//   const saved = readJSON<Prefs>("premodern:prefs", {});      writeJSON("premodern:prefs", saved);
//   const text = readText("your-cards:deck");                  writeText("theme", "dark");
//   remove("premodern:prefs", "theme");                        remove("premodern:prefs-tab", { area: "session" });

export type StorageArea = "local" | "session";

function area(a: StorageArea): Storage {
  return a === "session" ? sessionStorage : localStorage;
}

/** The stored string, or "" when there is none or storage is refused. */
export function readText(key: string, a: StorageArea = "local"): string {
  try {
    return area(a).getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** Stores `value` (removes the key for ""); false when storage refused it. */
export function writeText(key: string, value: string, a: StorageArea = "local"): boolean {
  try {
    if (value) area(a).setItem(key, value);
    else area(a).removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** The stored JSON value, or `fallback` when there is none, it doesn't parse or storage is refused. */
export function readJSON<T>(key: string, fallback: T, a: StorageArea = "local"): T {
  try {
    const raw = area(a).getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Stores `value` as JSON; false when storage refused it. */
export function writeJSON(key: string, value: unknown, a: StorageArea = "local"): boolean {
  try {
    area(a).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Removes the keys; a last `{ area: "session" }` picks sessionStorage. */
export function remove(...keys: (string | { area: StorageArea })[]): void {
  const last = keys[keys.length - 1];
  const a = typeof last === "object" ? last.area : "local";
  for (const k of keys) {
    if (typeof k !== "string") continue;
    try {
      area(a).removeItem(k);
    } catch {}
  }
}
