/**
 * A price move, the site's one rendering: a triangle (▲ dearer, ▼ cheaper, — about the same) and the signed
 * whole percent, neutral ink (green and red mean share significance, never price). Ink 600 from `big` (default
 * 10%), muted below; the visually hidden text says "getting more expensive" / "getting cheaper" / "about the
 * same". Styles: `.pchg*` in app/globals.css. The move itself: lib/price-move.ts priceMove(now, before).
 *
 *   <PriceChange change={0.25} />              -> ▲ +25%
 *   <PriceChange change={-0.02} big={0.03} />  -> ▼ −2%, muted (Budget's Prices to watch mark 3%+)
 *
 * Why: price moves were drawn twice, as these neutral marks (Budget) and as coloured ChangeChips (Cards, a card's
 * page).
 */
export default function PriceChange({ change, big = 0.1 }: { change: number; big?: number }) {
  const r = Math.round(100 * change);
  const dir = r > 0 ? "rise" : r < 0 ? "fall" : "same";
  // On the whole percent shown, so the mark and the label agree (a 2.6% move reads "+3%" and counts as 3%).
  const isBig = r !== 0 && Math.abs(r) >= Math.round(100 * big);
  return (
    <span className={`pchg pchg-${dir}${isBig ? " pchg-big" : ""}`}>
      {r > 0 ? "+" : r < 0 ? "−" : "±"}
      {Math.abs(r)}%
      <span className="sr-only">{isBig ? (r > 0 ? " (getting more expensive)" : " (getting cheaper)") : " (about the same)"}</span>
    </span>
  );
}
