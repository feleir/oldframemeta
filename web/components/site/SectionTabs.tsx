"use client";

import { usePathname } from "next/navigation";
import type { GameFormat } from "@/lib/formats";
import CarryLink from "./CarryLink";
import { tabsFor } from "./nav";

/**
 * The pages of the current section (components/site/nav.ts NAV_SECTIONS) as a row of tabs at the top of the page:
 * "Overview · Over time · Matchups · Regions · Ban watch" on the Meta pages, "Archetypes · Rogue",
 * "Budget · Your cards · Deck builder". Only on those pages themselves (an archetype's or a card's own page shows
 * none) and only for a section with more than one. Links, not an ARIA tablist: each tab is a page.
 */
export default function SectionTabs({ format }: { format: GameFormat }) {
  const pathname = usePathname() ?? "/";
  const found = tabsFor(format, pathname);
  if (!found) return null;
  const { section, current } = found;
  return (
    <nav aria-label={`${section.label} pages`} className="-mx-4 mb-5 overflow-x-auto border-b border-line px-4">
      <ul className="flex min-w-max gap-1">
        {section.tabs.map((t) => {
          const here = t === current;
          return (
            <li key={t.href}>
              <CarryLink
                href={t.href}
                format={format}
                carry={t.carry !== false}
                aria-current={here ? "page" : undefined}
                title={t.hint}
                className={`relative flex min-h-11 items-center px-3 text-[15px] whitespace-nowrap transition-colors ${here ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {t.label}
                <span aria-hidden="true" className={`absolute inset-x-3 -bottom-px h-[2px] ${here ? "bg-accent" : "bg-transparent"}`} />
              </CarryLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
