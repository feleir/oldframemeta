/**
 * The Old Frame Meta mark: three old-frame cards rising like a bar chart, on table-felt green.
 * Same art as app/icon.svg (the favicon). Decorative next to the wordmark. Colours are the fixed
 * --logo-* tokens (app/globals.css): the felt green here is the accent's only home besides the nav marker.
 */
export default function Logo({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="pm-felt" cx="30%" cy="22%" r="85%">
          <stop offset="0" style={{ stopColor: "var(--logo-felt)" }} />
          <stop offset="1" style={{ stopColor: "var(--logo-felt-deep)" }} />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#pm-felt)" />
      <g strokeOpacity=".35" strokeWidth="1" style={{ stroke: "var(--logo-edge)", fill: "var(--logo-card)" }}>
        <rect x="9.5" y="31.5" width="13" height="22" rx="2.5" />
        <rect x="25.5" y="22.5" width="13" height="31" rx="2.5" />
        <rect x="41.5" y="12.5" width="13" height="41" rx="2.5" />
      </g>
      <rect x="12" y="34" width="8" height="7" rx="1" style={{ fill: "var(--logo-a)" }} />
      <rect x="28" y="25" width="8" height="9" rx="1" style={{ fill: "var(--logo-b)" }} />
      <rect x="44" y="15" width="8" height="11" rx="1" style={{ fill: "var(--logo-c)" }} />
      <g fillOpacity=".28" style={{ fill: "var(--logo-edge)" }}>
        <rect x="12" y="44" width="8" height="1.6" rx=".8" />
        <rect x="12" y="47.5" width="5.5" height="1.6" rx=".8" />
        <rect x="28" y="38" width="8" height="1.6" rx=".8" />
        <rect x="28" y="41.5" width="8" height="1.6" rx=".8" />
        <rect x="28" y="45" width="5.5" height="1.6" rx=".8" />
        <rect x="44" y="30" width="8" height="1.6" rx=".8" />
        <rect x="44" y="33.5" width="8" height="1.6" rx=".8" />
        <rect x="44" y="37" width="8" height="1.6" rx=".8" />
        <rect x="44" y="40.5" width="5.5" height="1.6" rx=".8" />
      </g>
    </svg>
  );
}
