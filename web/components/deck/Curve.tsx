/**
 * A deck's mana curve: non-land main-deck copies at mana value ≤1, 2, 3, 4, 5 and 6+ (`curve`, six counts).
 *
 *   <Curve curve={curve} caption="Mana curve · non-land main deck" />   the deck page: a figure with counts and labels
 *   <Curve curve={mine} avg={lists} />                                  the builder: bare bars, the lists' average as a dashed tick
 *
 * With a `caption` it is a <figure> whose label reads the numbers out; without one it is decorative (aria-hidden:
 * the builder's table above it says the same). Why: the deck page's Curve and the builder's CurveBars were two
 * drawings of the same six bars.
 */
export const CURVE_LABELS = ["≤1", "2", "3", "4", "5", "6+"];

export default function Curve({ curve, avg = null, caption }: { curve: number[]; avg?: number[] | null; caption?: string }) {
  const max = Math.max(1, ...curve, ...(avg ?? []));
  if (!caption)
    return (
      <div className="mt-2 flex gap-2" aria-hidden="true">
        {curve.map((n, i) => (
          <div key={i} className="relative h-16 flex-1">
            <span className="absolute inset-x-0 bottom-0 rounded-t-[2px] bg-[var(--ink-2)]" style={{ height: Math.round((64 * n) / max) }} />
            {avg && <span className="absolute inset-x-0 border-t-2 border-dashed border-[var(--band)]" style={{ bottom: Math.round((64 * avg[i]) / max) }} />}
          </div>
        ))}
      </div>
    );
  return (
    <figure className="mt-2" aria-label={`Mana curve: ${curve.map((n, i) => `${n} at ${CURVE_LABELS[i]}`).join(", ")}`}>
      <figcaption className="micro mb-2">{caption}</figcaption>
      <div className="flex h-24 items-end gap-2" aria-hidden="true">
        {curve.map((n, i) => (
          <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1">
            <span className="num text-label text-ink-2">{n || ""}</span>
            <span className="block w-full rounded-t-[2px] bg-[var(--ink-2)]" style={{ height: `${Math.round((60 * n) / max)}px` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2 border-t border-line pt-1" aria-hidden="true">
        {CURVE_LABELS.map((l) => (
          <span key={l} className="num flex-1 text-center text-label text-muted">
            {l}
          </span>
        ))}
      </div>
    </figure>
  );
}
