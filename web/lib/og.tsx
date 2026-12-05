// Share images (Open Graph / Twitter cards, 1200 × 630) drawn with next/og (Satori) in the site's
// "Almanac" style: paper and ink, Newsreader title, IBM Plex Sans figures, IBM Plex Mono labels.
// Satori reads no CSS variables and no woff2, so the colours are the light theme's hex values
// (app/globals.css, docs/design/REVIEW.md §4.2) and the fonts are the .woff files of the same
// Fontsource subsets in assets/fonts (latin and latin-ext; SIL OFL, licences beside them).
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sourceLabel } from "./format";

export const OG_SIZE = { width: 1200, height: 630 };

/** The light theme's tokens, as hex (Satori has no CSS variables). */
const C = {
  paper: "#f5f1e8",
  surface: "#fbf9f4",
  sunken: "#ebe5d7",
  ink: "#1c1a16",
  ink2: "#47423a",
  muted: "#655e52",
  line: "#d9d1bf",
  up: "#1d6a22",
  down: "#a3261c",
  // logo art (--logo-*)
  felt: "#2f6b56",
  feltDeep: "#173a2f",
  card: "#f3ead2",
  artA: "#2a78d6",
  artB: "#eb6834",
  artC: "#1baf7a",
};

type Font = { name: string; data: Buffer; weight: 400 | 500 | 600; style: "normal" };
let fonts: Font[] | null = null;
async function loadFonts(): Promise<Font[]> {
  if (!fonts) {
    const dir = join(process.cwd(), "assets/fonts");
    const files: [string, string, Font["weight"]][] = [
      ["Newsreader", "newsreader-{s}-600-normal.woff", 600],
      ["Plex Sans", "ibm-plex-sans-{s}-400-normal.woff", 400],
      ["Plex Sans", "ibm-plex-sans-{s}-600-normal.woff", 600],
      ["Plex Mono", "ibm-plex-mono-{s}-500-normal.woff", 500],
    ];
    fonts = await Promise.all(
      files.flatMap(([name, file, weight]) =>
        ["latin", "latin-ext"].map(async (s) => ({ name, data: await readFile(join(dir, file.replace("{s}", s))), weight, style: "normal" as const })),
      ),
    );
  }
  return fonts;
}

/** The small logo mark (three rising cards on felt), as plain divs for Satori. */
function Mark({ size }: { size: number }) {
  const u = size / 64;
  const card = (x: number, y: number, h: number, art: string, artH: number) => (
    <div
      style={{
        position: "absolute",
        left: x * u,
        top: y * u,
        width: 13 * u,
        height: h * u,
        background: C.card,
        borderRadius: 2.5 * u,
        display: "flex",
        justifyContent: "center",
      }}
    >
      <div style={{ marginTop: 2.5 * u, width: 8 * u, height: artH * u, background: art, borderRadius: u }} />
    </div>
  );
  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: 14 * u,
        background: `radial-gradient(circle at 30% 22%, ${C.felt} 0%, ${C.feltDeep} 85%)`,
        display: "flex",
      }}
    >
      {card(9.5, 31.5, 22, C.artA, 7)}
      {card(25.5, 22.5, 31, C.artB, 9)}
      {card(41.5, 12.5, 41, C.artC, 11)}
    </div>
  );
}

/** A change: direction (significance decides the shape, as on the site) and its text, e.g. "1.7 pts". */
export interface OgChange {
  dir: "up" | "down" | "flat";
  text: string;
}

/** The site's change mark: a triangle (up/down, coloured, semibold) or a small grey square. */
function ChangeMark({ change, size }: { change: OgChange; size: number }) {
  const color = change.dir === "up" ? C.up : change.dir === "down" ? C.down : C.muted;
  const s = Math.round(size * 0.55);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: Math.round(size * 0.3), color, fontWeight: change.dir === "flat" ? 400 : 600 }}>
      <svg width={s} height={s} viewBox="0 0 10 10">
        {change.dir === "up" ? (
          <path d="M5 1L9.5 9H0.5Z" fill={color} />
        ) : change.dir === "down" ? (
          <path d="M5 9L9.5 1H0.5Z" fill={color} />
        ) : (
          <rect x="2.5" y="2.5" width="5" height="5" fill={color} />
        )}
      </svg>
      {change.text}
    </div>
  );
}

export interface Bar {
  label: string;
  value: number; // 0..1
  change?: OgChange;
}

// Scryfall answers 400 to a request without a User-Agent (its API rules ask for one and an Accept header);
// Node's fetch sends none, so until 19 Nov 2026 every archetype share image showed name tiles, not cards.
const SCRYFALL_HEADERS = { "User-Agent": "OldFrameMeta/1.0 (+https://oldframemeta.com)", Accept: "image/*" };

/** A card image as a data URI (fetched here, with a timeout, so a slow CDN can't break the image); null on failure. */
async function inline(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const r = await fetch(url, { headers: SCRYFALL_HEADERS, signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    return `data:${r.headers.get("content-type") ?? "image/jpeg"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * How long others may keep a share image: an hour in browsers, a day in shared caches (Cloudflare, the unfurl
 * bots' own), so Discord or Slack fetching a link again does not draw it again. The data changes once a day at
 * most (the refresh job), and the page cache (lib/page-cache.ts) keeps each image until the next data load.
 */
export const OG_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400";

/** The footer's credit for a format's decks: its sources (lib/formats.ts FormatProfile.sources). */
export const sourcesCredit = (sources: string) => `shares of reported decks, ${sources}`;

/**
 * The footer's credit for one deck or event: its sources ("results from tcdecks.net and MTGTop8"), and
 * TopDeck.gg in the words its Developer Terms ask for ("Data provided by TopDeck.gg").
 */
export function sourceCredit(sources: (string | null | undefined)[]): string {
  const keys = [...new Set(sources.filter((s): s is string => !!s))];
  const others = keys.filter((s) => s !== "topdeck").map(sourceLabel);
  return [others.length ? `results from ${others.join(" and ")}` : null, keys.includes("topdeck") ? "Data provided by TopDeck.gg" : null].filter(Boolean).join(" · ");
}

/** A card name tile, where an image could not be fetched. */
function NameTile({ name, width, height, fontSize }: { name: string; width: number; height: number; fontSize: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        width,
        height,
        padding: 12,
        borderRadius: 7,
        border: `1px solid ${C.line}`,
        background: C.surface,
        color: C.ink,
        fontSize,
        fontWeight: 600,
      }}
    >
      {name}
    </div>
  );
}

/**
 * A share card: kicker, title, a line of facts (with an optional change mark), then bars or card images.
 * With `hero`, one large card image stands to the right of the title, facts and bars (a card's page).
 * `barsCaption` labels the bars (when they are not shares of decks) and `barsScale: "full"` draws them
 * against 100% instead of the largest one.
 */
export async function shareImage(o: {
  kicker: string;
  title: string;
  facts: string;
  change?: OgChange;
  bars?: Bar[];
  barsCaption?: string;
  barsScale?: "max" | "full";
  cards?: { name: string; image: string | null }[]; // shown as images; a name tile when the image can't be fetched
  hero?: { name: string; image: string | null };
  footer: string;
}) {
  const max = o.barsScale === "full" ? 1 : Math.max(0.01, ...(o.bars ?? []).map((b) => b.value));
  const [cards, hero] = await Promise.all([
    o.cards ? Promise.all(o.cards.slice(0, 6).map(async (c) => ({ ...c, data: await inline(c.image) }))) : null,
    o.hero ? inline(o.hero.image).then((data) => ({ ...o.hero!, data })) : null,
  ]);
  // Up to ~40 characters a line at 54 px: a long title (an event's name) takes two lines at most.
  const title = o.title.length > 80 ? `${o.title.slice(0, 79).replace(/\s+\S*$/, "")}…` : o.title;
  const titleSize = title.length > 30 ? 54 : title.length > 22 ? 68 : o.bars ? 76 : 84;
  const HERO = { width: 270, height: 376 };
  const body = (
    <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
      <div style={{ display: "flex", marginTop: 14, fontFamily: "Newsreader", fontSize: titleSize, fontWeight: 600, lineHeight: 1.02, letterSpacing: -1, color: C.ink }}>
        {title}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 14, fontSize: o.facts.length > 56 ? 26 : 30, color: C.ink2 }}>
        {o.facts}
        {o.change ? <ChangeMark change={o.change} size={30} /> : null}
      </div>
      <div style={{ display: "flex", flex: 1, marginTop: 24, alignItems: "flex-end" }}>
        {o.bars && (
          <div style={{ display: "flex", flexDirection: "column", width: "100%" }}>
            {o.barsCaption ? (
              <div style={{ display: "flex", fontFamily: "Plex Mono", fontSize: 17, letterSpacing: 1.5, color: C.muted, textTransform: "uppercase", paddingBottom: 4 }}>
                {o.barsCaption}
              </div>
            ) : null}
            {o.bars.map((b) => (
              <div key={b.label} style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 26, padding: "5px 0", borderBottom: `1px solid ${C.line}` }}>
                <div style={{ display: "flex", width: hero ? 260 : 320, fontWeight: 600 }}>{b.label}</div>
                <div style={{ display: "flex", flex: 1, height: 10, background: C.sunken }}>
                  <div style={{ display: "flex", width: `${(100 * b.value) / max}%`, height: 10, background: C.ink2 }} />
                </div>
                <div style={{ display: "flex", width: 96, justifyContent: "flex-end", fontWeight: 600 }}>{(100 * b.value).toFixed(1)}%</div>
                {hero ? null : (
                  <div style={{ display: "flex", width: 110, justifyContent: "flex-start", fontSize: 24 }}>{b.change ? <ChangeMark change={b.change} size={24} /> : null}</div>
                )}
              </div>
            ))}
          </div>
        )}
        {cards && (
          <div style={{ display: "flex", gap: 18 }}>
            {cards.map((c) =>
              c.data ? (
                <img key={c.name} src={c.data} width={150} height={209} style={{ borderRadius: 7 }} alt="" />
              ) : (
                <NameTile key={c.name} name={c.name} width={150} height={209} fontSize={20} />
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: "48px 72px 40px",
          background: C.paper,
          color: C.ink,
          fontFamily: "Plex Sans",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <Mark size={52} />
          <div style={{ display: "flex", fontFamily: "Plex Mono", fontSize: 22, letterSpacing: 2, color: C.muted, fontWeight: 500, textTransform: "uppercase" }}>
            {o.kicker}
          </div>
        </div>
        <div style={{ display: "flex", marginTop: 22, borderTop: `3px solid ${C.ink}` }} />
        {hero ? (
          <div style={{ display: "flex", flex: 1, gap: 40 }}>
            {body}
            <div style={{ display: "flex", marginTop: 16 }}>
              {hero.data ? (
                <img src={hero.data} width={HERO.width} height={HERO.height} style={{ borderRadius: 14 }} alt="" />
              ) : (
                <NameTile name={hero.name} width={HERO.width} height={HERO.height} fontSize={30} />
              )}
            </div>
          </div>
        ) : (
          body
        )}
        <div style={{ display: "flex", marginTop: 20, paddingTop: 12, borderTop: `1px solid ${C.line}`, fontFamily: "Plex Mono", fontSize: 19, color: C.muted }}>
          {o.footer}
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: await loadFonts(), headers: { "Cache-Control": OG_CACHE_CONTROL } },
  );
}
