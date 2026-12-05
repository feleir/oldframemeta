"use client";

import { useRef, useState, type ReactNode } from "react";

/**
 * Phone-only "Show all N" for a list: below 768 px only the first 3 items of the `<ul>`/`<ol>`
 * passed as children show until the button is pressed (focus then moves to the 4th item's first
 * link); from 768 px everything shows and there is no button. Server-rendered folded, so nothing
 * moves on hydration.
 *
 *   <PhoneShowAll total={rows.length}><ul>…</ul></PhoneShowAll>
 */
export default function PhoneShowAll({ total, children }: { total: number; children: ReactNode }) {
  const [all, setAll] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref}>
      <div className={all ? "" : "max-md:[&>*>li:nth-child(n+4)]:hidden"}>{children}</div>
      {!all && total > 3 && (
        <button
          type="button"
          className="btn mt-4 md:hidden"
          onClick={() => {
            setAll(true);
            requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>("li:nth-child(4) a")?.focus());
          }}
        >
          Show all {total}
        </button>
      )}
    </div>
  );
}
