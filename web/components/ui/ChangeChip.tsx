/**
 * Change mark (a text mark, not a pill): a CSS triangle and the signed value in --up / --down,
 * semibold, when the change is significant; a small muted square when it is within normal
 * variation. Never colour alone: the shape and the sign carry the meaning. The visually hidden
 * text says it once ("beyond" / "within normal variation"); there is no default tooltip, so
 * screen readers never hear the phrase twice. Styles: `.chg*` in app/globals.css.
 *
 *   <ChangeChip delta={0.017} significant />            -> ▲ +1.7 pts   (sr: "(beyond normal variation)")
 *   <ChangeChip delta={-0.004} significant={false} />   -> ■ −0.4 pts   (sr: "(within normal variation)")
 *   unit="%" for percentage changes (delta already in percent units), digits for precision;
 *   `title` adds a hover note (e.g. "12% in Jan → 40% in Oct"). Font size follows the parent.
 *   basis="size" when `significant` is a size threshold, not a test (price moves of 10%+): the hidden
 *   text then says "a big move" / "a small move", keeping "normal variation" for tested changes.
 */
export default function ChangeChip({
  delta,
  significant = true,
  unit = "pts",
  digits = 1,
  title,
  basis = "chance",
  className = "",
}: {
  delta: number; // share points as a fraction (0.017 = +1.7 pts), or a raw number when unit !== "pts"
  significant?: boolean;
  unit?: "pts" | "%" | "";
  digits?: number;
  title?: string;
  basis?: "chance" | "size"; // what `significant` means: beyond chance (a test), or a big move (a threshold)
  className?: string;
}) {
  const v = unit === "pts" ? 100 * delta : delta;
  const rounded = Number(v.toFixed(digits));
  const dir = !significant || rounded === 0 ? "flat" : rounded > 0 ? "up" : "down";
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "±";
  const words = basis === "size" ? [" (a small move)", " (a big move)"] : [" (within normal variation)", " (beyond normal variation)"];
  const sr = dir === "flat" ? (rounded !== 0 ? words[0] : "") : words[1];
  return (
    <span className={`num chg chg-${dir} ${className}`} title={title}>
      <span>
        {sign}
        {Math.abs(rounded).toFixed(digits)}
        {unit === "%" ? "%" : null}
      </span>
      {unit === "pts" && <span className="chg-unit">pts</span>}
      {sr && <span className="sr-only">{sr}</span>}
    </span>
  );
}

/** Legend for the marks: "▲▼ a change beyond normal variation; ■ within it" (shapes drawn in CSS). */
export function ChangeKey() {
  return (
    <>
      <span className="chg chg-up" aria-hidden="true" />
      <span className="chg chg-down ml-0.5" aria-hidden="true" />
      <span className="sr-only">Coloured triangles:</span> a change beyond normal variation;{" "}
      <span className="chg chg-flat" aria-hidden="true" />
      <span className="sr-only">grey square:</span> within it.
    </>
  );
}
