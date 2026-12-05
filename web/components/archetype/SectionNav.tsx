/**
 * The archetype page's "On this page" bar. It sticks under the site header (--header-h) while the page scrolls: a link back
 * to the top, then one link per section the page shows in page order (Results last, as on the page, in ink), and at
 * the right end the filters in force ("3M · Paper · 64+ · Top 8"), a link up to the filter bar, so they stay in view
 * all the way down. The section links are SectionLinks (client): the section in view is marked (aria-current) and
 * the list fades at an edge that scrolls sideways (phones). Server-rendered without a mark; plain anchors.
 *
 *   <SectionNav links={[{ href: "#cost-h", label: "Cost" }, { href: "#results-h", label: "Results", main: true }]} filters={["3M", "Paper"]} />
 *
 * The page gives its headings a scroll margin taller than header and bar together.
 */
import SectionLinks, { type SectionLink } from "./SectionLinks";

export type { SectionLink };

export default function SectionNav({ links, filters, className = "" }: { links: SectionLink[]; filters?: string[]; className?: string }) {
  if (links.length < 2) return null;
  return (
    <nav aria-label="On this page" className={`sticky top-(--header-h) z-20 -mx-4 flex items-center border-b border-line bg-bg/95 px-4 backdrop-blur-sm ${className}`}>
      <span className="micro shrink-0 pr-2 max-md:hidden">On this page</span>
      <SectionLinks links={links} />
      {filters?.length ? (
        <a
          href="#filters"
          title="Filters in force: change them at the top of the page"
          className="num ml-2 flex min-h-8 max-w-[42%] shrink-0 items-center gap-1.5 rounded-[4px] border border-line bg-surface px-2 text-[12.5px] text-ink-2 hover:bg-sunken hover:text-ink md:max-w-[40ch]"
        >
          <span className="sr-only">Filters: </span>
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
            <path d="M3 5h18l-7 8v6l-4 2v-8z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          </svg>
          <span className="truncate">{filters.join(" · ")}</span>
        </a>
      ) : null}
    </nav>
  );
}
