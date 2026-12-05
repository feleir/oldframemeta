import type { NextConfig } from "next";

// Pages removed to keep the site simple; old links go home (the Old School ones to the format
// switch and to /xpoints) and keep their query string. Redirects that need the database
// (the old archetype tab URLs) are route files.
const gone = ["/prep", "/report", "/report/rss.xml", "/report/summary.txt", "/your-cards", "/collection"];

// Security headers on every answer. The CSP has no nonce on purpose: Next.js reads a nonce from the
// request's CSP header and writes it into each rendering, so every page would differ and the page
// cache (lib/page-cache.ts) could keep none (it skips such requests). Next.js's inline bootstrap
// scripts and the theme script (app/layout.tsx) then need 'unsafe-inline': a hash would do for the
// theme script, but Next.js 16 also inlines each page's RSC payload (`self.__next_f.push(…)`, different
// on every page), which no fixed hash list covers (docs/SECURITY.md). The rest is locked to
// this site, plus Scryfall's card images. `next dev` also needs 'unsafe-eval' (React's error stacks).
const dev = process.env.NODE_ENV === "development";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.scryfall.io",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");
const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, // same-site links keep their format (lib/request-mode.ts)
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Pages read local read-only SQLite databases when rendered; rendered pages are kept until the next data load (lib/page-cache.ts).
  output: "standalone",
  poweredByHeader: false,
  // Metadata in <head> for every visitor, not only for crawlers: one rendering per URL, which the
  // page cache (lib/page-cache.ts) keeps; streaming it buys nothing once pages come from memory.
  htmlLimitedBots: /.*/,
  async headers() {
    // The service worker and its rules (public/sw.js): always checked for a new version.
    const sw = [{ key: "Cache-Control", value: "no-cache" }];
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/sw.js", headers: sw },
      { source: "/sw-rules.js", headers: sw },
    ];
  },
  async redirects() {
    return [
      ...gone.map((source) => ({ source, destination: "/", permanent: true })),
      { source: "/meta", destination: "/", permanent: false },
      // Search lives on the Cards page (and in the header); `q` carries over.
      { source: "/search", destination: "/cards", permanent: false },
      { source: "/oldschool", destination: "/?format=oldschool", permanent: false },
      { source: "/oldschool/points", destination: "/xpoints?format=oldschool", permanent: false },
      { source: "/points", destination: "/xpoints?format=oldschool", permanent: true },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
