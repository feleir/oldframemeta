// A card's mana cost as symbols: "{2}{R}{R}" → ② 🔴 🔴. Coloured mana and {C} use the Mana font
// glyphs (ManaSymbol, needs ManaSprite on the page); generic and X costs are a grey circle with the
// number; anything else (hybrid, Phyrexian, snow) is shown as text in a circle. Labelled once for
// screen readers ("Mana cost: 2, red, red"); split cards show both halves ("{R} // {U}").
import ManaSymbol, { manaName } from "./ManaSymbol";

const COLORED = /^[WUBRGC]$/;

function Generic({ text, size }: { text: string; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <circle cx="16" cy="16" r="15.5" fill="var(--mana-C)" stroke="var(--pip-ring)" strokeWidth="1" />
      <text x="16" y="17" textAnchor="middle" dominantBaseline="middle" fontSize={text.length > 1 ? 15 : 19} fontWeight="700" fill="var(--pip-ink)" fontFamily="var(--font-sans)">
        {text}
      </text>
    </svg>
  );
}

/** "{2}{R}{R}" → ["2", "R", "R"]; halves of a split card separated by "//". */
export function manaTokens(cost: string): string[] {
  return cost.split(/(\/\/)/).flatMap((part) => (part === "//" ? ["//"] : [...part.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])));
}

export default function ManaCost({ cost, size = 18 }: { cost: string | null | undefined; size?: number }) {
  if (!cost) return null;
  const tokens = manaTokens(cost);
  if (!tokens.length) return null;
  const label = tokens.map((t) => (t === "//" ? "and" : COLORED.test(t) ? manaName(t) : t)).join(", ");
  return (
    <span role="img" aria-label={`Mana cost: ${label}`} className="inline-flex items-center gap-[2px] align-[-3px]">
      {tokens.map((t, i) =>
        t === "//" ? (
          <span key={i} aria-hidden="true" className="px-1 text-muted">
            {"//"}
          </span>
        ) : COLORED.test(t) ? (
          <ManaSymbol key={i} color={t} size={size} />
        ) : (
          <Generic key={i} text={t.replace("/", "")} size={size} />
        ),
      )}
    </span>
  );
}
