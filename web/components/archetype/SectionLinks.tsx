"use client";

/**
 * The section links of the archetype page's bar (SectionNav): "↑ Top", then the sections in page order. While the
 * page scrolls, the link of the section in view gets aria-current="location" (an IntersectionObserver on the
 * sections, in a band under the sticky header and bar) and is scrolled into view inside the bar; above the first
 * section nothing is marked. When the list is wider than the bar (phones), the edge with more links fades
 * (`.edge-fade` in app/globals.css), so it reads as scrolling sideways. Server-rendered with no mark and the end faded.
 *
 *   <SectionLinks links={[{ href: "#cost-h", label: "Cost" }, { href: "#results-h", label: "Results", main: true }]} />
 */
import { useEffect, useRef, useState } from "react";
import { Arrow } from "@/components/ui/Glyph";

export interface SectionLink {
  href: string; // "#id" of the section's heading
  label: string;
  main?: boolean; // the link most visits want (Results): ink, semibold
}

type Fade = "start" | "end" | "both" | "none";

// The band where a section counts as "in view": below the header (--header-h in globals.css) and this bar (41 px,
// with room: BAR), down to mid-screen.
const BAR = 51;
const headerHeight = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 61;

export default function SectionLinks({ links }: { links: SectionLink[] }) {
  const [active, setActive] = useState<string | null>(null);
  const [fade, setFade] = useState<Fade>("end");
  const list = useRef<HTMLUListElement>(null);
  const hrefs = links.map((l) => l.href).join(" ");

  // Which section is in view.
  useEffect(() => {
    const ids = hrefs.split(" ");
    const found = ids
      .map((href) => {
        const h = document.getElementById(href.slice(1));
        // The heading's section (the whole block), else the heading itself.
        return h ? { href, el: (h.closest("section") ?? h) as Element } : null;
      })
      .filter((x): x is { href: string; el: Element } => x !== null);
    if (!found.length) return;
    const top = headerHeight() + BAR;
    const inBand = new Set<Element>();
    const pick = () => {
      const hit = found.find((f) => inBand.has(f.el));
      if (hit) setActive(hit.href);
      // Above the first section (the hero): nothing is marked. Between two sections the last one stays marked.
      else if (found[0].el.getBoundingClientRect().top > top) setActive(null);
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inBand.add(e.target);
          else inBand.delete(e.target);
        }
        pick();
      },
      { rootMargin: `-${top}px 0px -50% 0px` },
    );
    for (const f of found) io.observe(f.el);
    return () => io.disconnect();
  }, [hrefs]);

  // Keep the marked link visible inside the bar (it scrolls sideways on phones), without moving the page.
  useEffect(() => {
    const ul = list.current;
    const a = active && ul?.querySelector<HTMLElement>(`a[href="${active}"]`);
    if (!ul || !a) return;
    const left = a.offsetLeft - ul.offsetLeft;
    if (left < ul.scrollLeft || left + a.offsetWidth > ul.scrollLeft + ul.clientWidth) ul.scrollTo({ left: Math.max(0, left - 24), behavior: "smooth" });
  }, [active]);

  // Fade the edge(s) with more links beyond them.
  useEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const update = () => {
      const more = ul.scrollWidth - ul.clientWidth;
      const start = ul.scrollLeft > 2;
      const end = ul.scrollLeft < more - 2;
      setFade(start && end ? "both" : start ? "start" : end ? "end" : "none");
    };
    update();
    ul.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      ul.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const item = "flex min-h-9 items-center rounded-[4px] px-2.5 text-[14px] hover:bg-sunken hover:text-ink";
  return (
    <ul ref={list} data-fade={fade} className="edge-fade flex min-w-0 flex-1 gap-0.5 overflow-x-auto py-0.5 whitespace-nowrap [scrollbar-width:none]">
      {/* Back up from anywhere: on a phone the page is many screens long. */}
      <li className="shrink-0">
        <a href="#top" aria-label="Back to the top" className={`${item} pl-0 text-ink-2 md:pl-2.5`}>
          <Arrow dir="up" className="mr-1" />
          <span aria-hidden="true">Top</span>
        </a>
      </li>
      {links.map((l) => {
        const here = l.href === active;
        return (
          <li key={l.href} className="shrink-0">
            <a
              href={l.href}
              aria-current={here ? "location" : undefined}
              className={`${item} ${here ? "bg-sunken text-ink shadow-[inset_0_-2px_0_var(--ink)]" : l.main ? "font-semibold text-ink" : "text-ink-2"}`}
            >
              {l.label}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
