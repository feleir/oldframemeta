// The site's three typefaces, self-hosted (Fontsource 5.3.0 woff2 files in app/fonts, SIL OFL):
// Newsreader 600 (headings, big figures), IBM Plex Sans 400/600 (body, data), IBM Plex Mono 500
// (labels). Each family is two next/font/local calls under one font-family name: the latin files
// (preloaded) and the latin-ext files (loaded only when a page has such letters, e.g. "Jiří
// Hradecký"), told apart by unicode-range like Fontsource's own CSS. So a Czech or Polish name
// renders in Plex, never in a fallback font. The metric-matched fallbacks ("Plex Sans Fallback"
// …) are @font-face rules in app/globals.css, which builds the font stacks (--font-sans …).
// Symbols outside both subsets (arrows, ≥, ≈, ▲ ▼ ■) are drawn instead: components/ui/Glyph.tsx.
import localFont from "next/font/local";

// next/font needs literal options, so the unicode ranges (Fontsource's "latin" and "latin-ext")
// are repeated in each call below. The declared font-family must equal the latin call's exported
// name (plexSans, newsreader, plexMono): that is the name next/font puts in the CSS variable.

export const plexSans = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  declarations: [
    { prop: "font-family", value: "plexSans" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
  variable: "--font-plex-sans",
  adjustFontFallback: false,
});
export const plexSansExt = localFont({
  src: [
    { path: "./fonts/ibm-plex-sans-latin-ext-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-sans-latin-ext-600-normal.woff2", weight: "600", style: "normal" },
  ],
  declarations: [
    { prop: "font-family", value: "plexSans" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
  preload: false,
  adjustFontFallback: false,
});

export const newsreader = localFont({
  src: [{ path: "./fonts/newsreader-latin-600-normal.woff2", weight: "600", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "newsreader" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
  variable: "--font-newsreader",
  adjustFontFallback: false,
});
export const newsreaderExt = localFont({
  src: [{ path: "./fonts/newsreader-latin-ext-600-normal.woff2", weight: "600", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "newsreader" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
  preload: false,
  adjustFontFallback: false,
});

export const plexMono = localFont({
  src: [{ path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "plexMono" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
  variable: "--font-plex-mono",
  adjustFontFallback: false,
});
export const plexMonoExt = localFont({
  src: [{ path: "./fonts/ibm-plex-mono-latin-ext-500-normal.woff2", weight: "500", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "plexMono" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
  preload: false,
  adjustFontFallback: false,
});

/** Classes for <html>: the three CSS variables. The latin-ext calls need no class: importing this
 *  module emits their @font-face rules, which share the family names above. */
export const fontClasses = [plexSans.variable, newsreader.variable, plexMono.variable].join(" ");

/** The latin-ext faces, exported so the module keeps them (their CSS is all they provide). */
export const extFaces = [plexSansExt, newsreaderExt, plexMonoExt];
