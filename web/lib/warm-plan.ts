// The warm-up's pure parts (lib/warm.ts): reading the pages to warm out of a rendered page. Unit-tested in
// lib/__tests__/warm.test.ts (warm.ts itself needs the running server).

/** The archetype slugs an Archetypes index page links to, in the order it lists them (by share), each once. */
export function archetypeSlugs(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/href="\/archetypes\/([a-z0-9-]+)[?"#]/g)) if (m[1] !== "unclassified" && !out.includes(m[1])) out.push(m[1]);
  return out;
}
