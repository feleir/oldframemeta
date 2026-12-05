export function pct(x: number | null | undefined, digits = 1): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "–" : `${(100 * x).toFixed(digits)}%`;
}

export function sourceLabel(s: string): string {
  return s === "tcdecks" ? "tcdecks.net" : s === "mtgtop8" ? "MTGTop8" : s === "mtgo" ? "mtgo.com" : s === "topdeck" ? "TopDeck.gg" : s;
}

export function plural(n: number, word: string): string {
  return `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
}
