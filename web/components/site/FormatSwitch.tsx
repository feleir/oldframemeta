"use client";

import { usePathname } from "next/navigation";
import Segmented from "@/components/ui/Segmented";
import { FORMATS, type GameFormat } from "@/lib/formats";
import { COOKIE_MAX_AGE, FORMAT_COOKIE } from "@/lib/request-mode";
import { sectionRoot } from "./nav";

/**
 * Premodern | Old School. Opens the same section in the other format (`?format=`), and remembers the
 * choice: the click writes the `fmt` cookie (as components/site/FormatOffer.tsx's "Stay in Old School" does; a link with `?format=` shows
 * that format without changing the visitor's choice: lib/request-mode.ts).
 * A full page load, not a client navigation: the header, menu and footer belong to the root
 * layout, which Next.js keeps between client navigations, and they depend on the format.
 * `formats`: the formats the database holds (lib/db.ts availableFormats); with one, no switch.
 */
function remember(f: GameFormat) {
  document.cookie = `${FORMAT_COOKIE}=${f}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

export default function FormatSwitch({ format, formats }: { format: GameFormat; formats: GameFormat[] }) {
  const root = sectionRoot(usePathname() ?? "/");
  if (formats.length < 2) return null;
  return (
    <Segmented
      as="a"
      label="Format"
      size="touch"
      options={FORMATS.map((f) => ({ key: f.key, label: f.label, href: `${root}?format=${f.key}`, active: format === f.key, onClick: () => remember(f.key) }))}
    />
  );
}
