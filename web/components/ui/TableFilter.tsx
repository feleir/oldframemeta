"use client";

import { useState } from "react";

/**
 * Name filter for a long server-rendered table: hides rows of `#tableId` whose `data-name` doesn't
 * contain the typed text (case- and accent-insensitive). Rows without data-name are left alone.
 *   <TableFilter tableId="arch-table" label="Filter archetypes" />
 */
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function TableFilter({ tableId, label, placeholder = "Filter by name…" }: { tableId: string; label: string; placeholder?: string }) {
  const [count, setCount] = useState<number | null>(null);
  const apply = (q: string) => {
    const table = document.getElementById(tableId);
    if (!table) return;
    const needle = norm(q.trim());
    let shown = 0;
    table.querySelectorAll<HTMLElement>("[data-name]").forEach((row) => {
      const hit = !needle || norm(row.dataset.name ?? "").includes(needle);
      row.hidden = !hit;
      if (hit) shown++;
    });
    setCount(needle ? shown : null);
  };
  return (
    <div className="flex items-center gap-2">
      <label className="flex items-center gap-2 text-[13px] text-ink-2">
        <span className="sr-only">{label}</span>
        <input
          type="search"
          placeholder={placeholder}
          onChange={(e) => apply(e.target.value)}
          className="min-h-9 w-56 max-w-full rounded-[4px] border border-control bg-surface px-2.5 text-[14px] text-ink placeholder:text-muted"
        />
      </label>
      <span aria-live="polite" className="meta">
        {count !== null ? `${count} shown` : ""}
      </span>
    </div>
  );
}
