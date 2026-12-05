"use client";

import { useId, useState, type ReactNode } from "react";
import { Caret } from "./Glyph";

/**
 * Phone-only disclosure: below 768 px the content sits behind a button (aria-expanded); from 768 px
 * the button is hidden and the content always shows. The server renders the folded state, so
 * nothing moves when the page hydrates. `open` starts it unfolded (say, when filters are active).
 *
 *   <PhoneFold label="Filter results" open={filtered}><form …/></PhoneFold>
 */
export default function PhoneFold({ label, open = false, className = "", children }: { label: string; open?: boolean; className?: string; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  const id = useId();
  return (
    <>
      <button type="button" className="btn btn-sm md:hidden" aria-expanded={shown} aria-controls={id} onClick={() => setShown((s) => !s)}>
        {label}
        <Caret up={shown} />
      </button>
      <div id={id} className={`${shown ? "" : "max-md:hidden"} ${className}`}>
        {children}
      </div>
    </>
  );
}
