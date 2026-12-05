"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Arrow } from "@/components/ui/Glyph";

/**
 * Horizontal scroller for wide tables: starts scrolled to the right end (the latest months),
 * fades the edges that have more content, and shows a "scroll for earlier months" hint when
 * the table doesn't fit. Only this container scrolls, never the page.
 */
export default function ScrollArea({ children, label, hint = "Scroll for earlier months" }: { children: ReactNode; label: string; hint?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () =>
      setEdges({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    el.scrollLeft = el.scrollWidth;
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <div className="relative">
      {edges.left && (
        <p className="meta mb-1 text-[12px]" aria-hidden>
          <Arrow dir="left" /> {hint}
        </p>
      )}
      <div ref={ref} tabIndex={0} role="region" aria-label={label} className="max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-focus">
        {children}
      </div>
      {edges.right && (
        <div aria-hidden className="pointer-events-none absolute top-0 right-0 bottom-0 w-8 bg-gradient-to-l from-bg to-transparent" />
      )}
    </div>
  );
}
