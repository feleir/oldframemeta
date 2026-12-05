/**
 * Range strip: where a deck's lists fall on a money scale (server-rendered divs, no JS). A hairline
 * track from 0 to `scale`, the full range (`min`–`max`) as a thin control-coloured line, the middle
 * 80% (`lo`–`hi`) as a band, the median as an ink tick, and an optional dashed `line` (a budget).
 * A band running past the end of the scale fades out. Strips sharing a `scale` compare directly.
 * Styles: `.strip*` in app/globals.css. Pass `label` (the figures in words): it is the strip's
 * accessible name.
 *
 *   <RangeStrip scale={600} lo={201} hi={317} median={271} line={300} label="Median €271; 80% of lists €201–€317" />
 */
export default function RangeStrip({
  scale,
  lo,
  hi,
  median,
  min,
  max,
  line,
  label,
  className = "",
}: {
  scale: number; // the right end of the strip, in money
  lo: number | null; // 10th percentile
  hi: number | null; // 90th percentile
  median: number | null;
  min?: number | null; // cheapest list (full range line)
  max?: number | null; // most expensive list
  line?: number | null; // dashed marker (a budget)
  label: string;
  className?: string;
}) {
  const s = scale > 0 ? scale : 1;
  const at = (v: number) => Math.max(0, Math.min(100, (100 * v) / s));
  const p = (v: number) => `${at(v).toFixed(2)}%`;
  return (
    <div className={`strip ${className}`} role="img" aria-label={label}>
      <span className="strip-track" />
      {min != null && max != null && <span className="strip-full" style={{ left: p(min), width: `${(at(max) - at(min)).toFixed(2)}%` }} />}
      {lo !== null && hi !== null && (
        <span
          className={`strip-band${hi > s ? " strip-over" : ""}`}
          style={{ left: p(lo), width: `max(2px, ${(at(hi) - at(lo)).toFixed(2)}%)` }}
        />
      )}
      {median !== null && <span className="strip-median" style={{ left: `clamp(0px, calc(${p(median)} - 1px), calc(100% - 3px))` }} />}
      {line != null && <span className="strip-line" style={{ left: p(line) }} />}
    </div>
  );
}
