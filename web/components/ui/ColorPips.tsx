import ManaSymbol, { MANA_ORDER, manaName } from "./ManaSymbol";

/**
 * Mana colour symbols for a colour identity, in WUBRG order, with an accessible label.
 *   <ColorPips colors="WG" />   (any order / extra characters are ignored)
 * Renders nothing for an empty string unless `colorless` is set (then the colourless symbol).
 */
export default function ColorPips({ colors, colorless = false, size = 16 }: { colors: string | null | undefined; colorless?: boolean; size?: number }) {
  const set = MANA_ORDER.filter((c) => (colors ?? "").toUpperCase().includes(c)) as string[];
  if (!set.length && colorless) set.push("C");
  if (!set.length) return null;
  return (
    <span className="inline-flex gap-0.5 align-middle" role="img" aria-label={`Colours: ${set.map(manaName).join(", ")}`}>
      {set.map((c) => (
        <ManaSymbol key={c} color={c} size={size} />
      ))}
    </span>
  );
}
