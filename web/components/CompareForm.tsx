"use client";
/**
 * "Compare lists" for a page of result rows: the rows carry <CompareCheck form="cmp" id={deckId} />
 * checkboxes (components/CompareCheck.tsx), and this form (GET /compare, one `d=` per checked list) opens them side by side.
 *
 *   <CompareForm id="cmp" hidden={{ format: "oldschool" }} />   // after the list
 *
 * With JavaScript it counts the checked boxes, sticks to the bottom of the screen once one is checked
 * and only submits 2–4 lists; without, it is a plain form (the page takes the first four).
 */
import Form from "next/form";
import { useEffect, useState } from "react";
import { MAX_COMPARE } from "@/lib/compare";

export default function CompareForm({ id, hidden = {} }: { id: string; hidden?: Record<string, string> }) {
  const [n, setN] = useState<number | null>(null); // null until hydrated: the no-JS form
  useEffect(() => {
    const count = () => setN(document.querySelectorAll(`input[type=checkbox][form="${id}"]:checked`).length);
    count(); // boxes the browser restored on back
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.type === "checkbox" && t.getAttribute("form") === id) count();
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, [id]);
  const ok = n === null || (n >= 2 && n <= MAX_COMPARE);
  const status =
    n === null ? `Tick 2 to ${MAX_COMPARE} lists, then compare.` : n === 0 ? `Tick 2 to ${MAX_COMPARE} lists to compare them.` : n === 1 ? "1 list ticked: tick one more." : n > MAX_COMPARE ? `${n} ticked: ${MAX_COMPARE} at most.` : `${n} lists ticked.`;
  return (
    <Form
      id={id}
      action="/compare"
      onSubmit={(e) => {
        if (!ok) e.preventDefault();
      }}
      className={`z-20 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-bg py-2 ${n ? "sticky bottom-0 shadow-[0_-4px_8px_-6px_rgba(0,0,0,0.25)]" : ""}`}
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" aria-disabled={!ok} className={`btn min-h-11 px-3.5 text-[14px] ${ok && n ? "btn-primary" : ""} ${ok ? "" : "opacity-60"}`}>
        Compare{n ? ` ${n}` : ""} lists
      </button>
      <span className="text-[13px] text-muted" aria-live="polite">
        {status}
      </span>
    </Form>
  );
}
