"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A sticky side rail without a scrollbar of its own: its `top` is the header's offset when it fits the window,
 * else negative by what does not fit, so it scrolls with the page until its bottom shows and then stays.
 * (A rail with max-height and overflow gave the page two scrollbars: the window's and the rail's.)
 *
 *   const { ref, top } = useStickyRail(76);
 *   <aside ref={ref} style={{ top }} className="sticky">…</aside>
 *
 * `offset` is the space kept above it (under the sticky site header), `gap` below it at the window's bottom.
 * Recomputed when the rail changes size (a tab, a fold) and on window resize.
 */
export function useStickyRail<T extends HTMLElement>(offset: number, gap = 16) {
  const ref = useRef<T>(null);
  const [top, setTop] = useState(offset);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setTop(Math.min(offset, window.innerHeight - el.offsetHeight - gap));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [offset, gap]);
  return { ref, top };
}
