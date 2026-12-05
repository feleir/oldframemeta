// A price move as a fraction: now / before − 1 (+0.25 = 25% dearer), or null without a before price. Pure;
// rendered by components/ui/PriceChange.tsx, tested in lib/__tests__/price-move.test.ts.
//
//   priceMove(12.5, 10)   // 0.25
//   priceMove(5, 0)       // null
//   isPriceMove(-0.1, 0.1) // true: the same size either way (9 / 10 − 1 is −0.0999…98 in floating point)

export function priceMove(now: number | null | undefined, before: number | null | undefined): number | null {
  if (now === null || now === undefined || !before) return null;
  return now / before - 1;
}

/** Whether a move is at least `min` either way, on the raw change (no rounding, so +x and −x always agree). */
export function isPriceMove(change: number, min: number): boolean {
  return Math.abs(change) >= min - 1e-9; // a hair under: 9 / 10 − 1 must count as the −10% it is
}
