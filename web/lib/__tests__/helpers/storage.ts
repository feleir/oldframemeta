// A Map-backed Web Storage for tests of the code that reads localStorage / sessionStorage.

/** Every Storage member over a Map; `refuse`: reads and writes throw, as a browser's blocked or full storage does. */
export function fakeStorage(refuse = false): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => {
      if (refuse) throw new Error("SecurityError");
      return m.get(k) ?? null;
    },
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => {
      if (refuse) throw new Error("QuotaExceededError");
      m.set(k, String(v));
    },
  };
}
