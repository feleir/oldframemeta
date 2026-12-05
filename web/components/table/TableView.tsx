"use client";

/**
 * Table view (app/table): a list to read across the table. Large copies and names, no prices; the main deck by
 * type, the sideboard beside it (below it on phones); totals; Copy as text; the screen kept on (useWakeLock, behind
 * a toggle, on by default where the browser can). The list is the link's fragment (lib/table-view.ts), so it works
 * for any list, saved decks offline included, without asking the server for anything but, once, the types of
 * cards this browser has not seen (when the link doesn't carry them).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import CopyButton from "@/components/CopyButton";
import ThemeToggle from "@/components/site/ThemeToggle";
import { Arrow } from "@/components/ui/Glyph";
import { isBasicName } from "@/lib/cards";
import { formatLabel } from "@/lib/formats";
import { readJSON, writeJSON } from "@/lib/storage";
import { groupIn, knownGroups, readTable, rememberGroups, tableBoards, tableText, type TableRow } from "@/lib/table-view";
import { buildCardsUrl } from "@/lib/build-api";
import { inFormat } from "@/lib/routes";
import FocusChrome from "./FocusChrome";
import { useWakeLock, type WakeStatus } from "./useWakeLock";

const WAKE_KEY = "table:wake";

const subscribeHash = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

const WAKE_TEXT: Record<WakeStatus, string> = {
  unsupported: "This browser can't keep the screen on: set the screen timeout in its settings.",
  off: "",
  on: "The screen stays on while this page is open.",
  refused: "The browser didn't allow keeping the screen on (battery saver?).",
};

export default function TableView() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => null);
  const table = useMemo(() => (hash === null ? null : readTable(hash)), [hash]);
  // Read from this browser at the first render; nothing that uses them is in the server's HTML (it has no list).
  const [known, setKnown] = useState<Record<string, string>>(() => (typeof window === "undefined" ? {} : knownGroups()));
  const [wake, setWake] = useState(() => typeof window === "undefined" || readJSON<boolean>(WAKE_KEY, true) !== false);
  const status = useWakeLock(wake && table !== null);

  // Cards whose type is known neither from the link nor from this browser: asked once (online), then remembered.
  const missing = useMemo(() => {
    if (!table) return [];
    return table.state.lines
      .filter((l) => l.board === "main")
      .filter((l, i) => !table.groups[i] && !groupIn(known, l.name) && !isBasicName(l.name))
      .map((l) => l.name);
  }, [table, known]);
  const format = table?.state.format ?? "premodern";
  const ask = missing.slice(0, 150).join("\u0000");
  useEffect(() => {
    if (!ask || !navigator.onLine) return;
    const ctl = new AbortController();
    // Types only: any currency will do (EUR), and with one the answer is cacheable; no CE setting.
    fetch(buildCardsUrl({ n: ask.split("\u0000") }, { format, currency: "eur", ce: null }), { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { cards?: { name: string; type_line: string | null }[] } | null) => {
        if (!j?.cards?.length) return;
        rememberGroups(j.cards);
        setKnown(knownGroups());
      })
      .catch(() => null);
    return () => ctl.abort();
  }, [ask, format]);

  if (hash === null) return <p className="text-[18px] text-muted">Reading the list…</p>;
  if (!table) {
    return (
      <div data-focus-view className="max-w-xl">
        <FocusChrome />
        <h1 className="text-[28px]">No list in this link</h1>
        <p className="mt-2 text-[17px] text-ink-2">
          Open a table view from a deck page, the deck builder or My decks.{" "}
          <a className="link" href="/build#my-decks">
            My decks <Arrow />
          </a>
        </p>
      </div>
    );
  }

  const boards = tableBoards(table.state.lines, (name, i) => table.groups[i] ?? groupIn(known, name));
  const title = table.name ?? "Deck list";
  const text = tableText(table.state.lines);
  const builderHref = inFormat(`/build#${(hash ?? "").replace(/^#/, "").split("&").filter((p) => !/^(name|g)=/.test(p)).join("&")}`, format);
  const setWakeChoice = (v: boolean) => {
    setWake(v);
    writeJSON(WAKE_KEY, v);
  };
  const back = (e: React.MouseEvent) => {
    // Back where the visitor came from on this site (the deck page, the builder); a link opened cold goes to the builder.
    let same = false;
    try {
      same = !!document.referrer && new URL(document.referrer).origin === window.location.origin;
    } catch {}
    if (same && window.history.length > 1) {
      e.preventDefault();
      window.history.back();
    }
  };

  return (
    <div id="table-view" data-focus-view className="table-view">
      <FocusChrome />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 print:hidden">
        <a href={builderHref} onClick={back} className="btn min-h-11 px-3 text-[15px]">
          <Arrow dir="left" className="mr-1" />
          Back
        </a>
        <CopyButton text={text} label="Copy as text" size="sm" />
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px]" title={WAKE_TEXT[status] || "Keep the screen from dimming while this page is open"}>
          <input
            type="checkbox"
            checked={wake && status !== "unsupported"}
            disabled={status === "unsupported"}
            onChange={(e) => setWakeChoice(e.target.checked)}
            className="size-[20px] accent-[var(--ink)]"
            data-wake={status}
          />
          Keep screen on
        </label>
        <span className="ml-auto flex items-center gap-2">
          <button type="button" className="btn min-h-11 px-3 text-[15px] max-sm:hidden" onClick={() => window.print()}>
            Print
          </button>
          <ThemeToggle />
        </span>
      </div>
      {WAKE_TEXT[status] && status !== "on" && (
        <p className="mt-1 text-[13.5px] text-muted print:hidden" role="status" data-wake-note>
          {WAKE_TEXT[status]}
        </p>
      )}

      <h1 className="mt-4 text-[28px] leading-[1.1] tracking-[-0.01em] md:text-[34px]">{title}</h1>
      <p className="num mt-1 text-[17px] text-ink-2">
        <b className="text-ink">{boards.mainCount}</b> main deck · <b className="text-ink">{boards.sideCount}</b> sideboard · {formatLabel(format)}
      </p>

      <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] print:grid-cols-[2fr_1fr]">
        <section aria-labelledby="tv-main">
          <h2 id="tv-main" className="sr-only">
            Main deck
          </h2>
          <div className="gap-x-10 lg:columns-2 print:columns-2">
            {boards.main.map((g) => (
              <Group key={g.group} title={g.group} count={g.count} rows={g.cards} />
            ))}
          </div>
          <p className="num mt-2 border-t-2 border-rule pt-1.5 text-[18px] font-semibold">Main deck: {boards.mainCount}</p>
        </section>
        {boards.sideCount > 0 && (
          <section aria-labelledby="tv-side">
            <Group id="tv-side" title="Sideboard" count={boards.sideCount} rows={boards.side} />
          </section>
        )}
      </div>
      {boards.unknown > 0 && boards.main.length > 1 && (
        <p className="mt-4 text-[13.5px] text-muted print:hidden">Cards this browser doesn&apos;t know the type of yet are under Other.</p>
      )}
      <p className="mt-6 text-[14px] print:hidden">
        <a className="link" href={builderHref}>
          Open in the deck builder <Arrow />
        </a>
      </p>
    </div>
  );
}

function Group({ id, title, count, rows }: { id?: string; title: string; count: number; rows: TableRow[] }) {
  return (
    <div className="mb-5 break-inside-avoid">
      <h3 id={id} className="flex items-baseline justify-between border-b-2 border-rule pb-1 font-serif text-[19px] font-semibold">
        <span>{title}</span>
        <span className="num text-[17px]">{count}</span>
      </h3>
      <ul>
        {rows.map((r) => (
          <li key={r.name} className="tv-row grid grid-cols-[2.25rem_minmax(0,1fr)] items-baseline gap-x-2 border-b border-line py-[7px] text-[20px] leading-[1.25]">
            <b className="num text-right font-bold">{r.qty}</b>
            <span className="min-w-0 break-words">{r.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
