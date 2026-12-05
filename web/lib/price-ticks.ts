// Axis ticks for price charts (components/charts/PriceLineSvg.tsx).

/** Up to five intervals of a 1–2–5 step covering lo..hi, starting at a multiple of the step. */
export function priceTicks(lo: number, hi: number): number[] {
  const range = Math.max(hi - lo, 0.01);
  const raw = range / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => range / s <= 5) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const out: number[] = [];
  for (let t = start; t < hi + step - 1e-9; t += step) out.push(Number(t.toFixed(4)));
  return out;
}
