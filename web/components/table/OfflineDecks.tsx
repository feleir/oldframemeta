"use client";

/**
 * The offline page (app/offline): what the service worker (public/sw.js) shows for a page it has no copy of while
 * the network is down. This browser's saved decks (lib/saved-decks.ts), each opening in table view, and the deck
 * pages the worker kept. Everything here comes from this browser, so it works with no network at all.
 */
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Arrow } from "@/components/ui/Glyph";
import { readSaved, type SavedDeck } from "@/lib/saved-decks";
import { SW_CACHES } from "@/lib/sw-caches";
import { tableHref } from "@/lib/table-view";
import FocusChrome from "./FocusChrome";

async function keptPages(): Promise<{ href: string; title: string }[]> {
  if (typeof caches === "undefined") return [];
  const cache = await caches.open(SW_CACHES.pages);
  const keys = [...(await cache.keys())].reverse(); // most recently opened first
  const out: { href: string; title: string }[] = [];
  for (const req of keys) {
    const res = await cache.match(req);
    const html = res ? await res.text() : "";
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1]?.replace(/ · Old Frame Meta$/, "") ?? "";
    const u = new URL(req.url);
    out.push({ href: u.pathname + u.search, title: decodeEntities(title) || u.pathname });
  }
  return out;
}

const noSubscribe = () => () => {};

const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export default function OfflineDecks() {
  // This browser's decks once hydrated (the server's HTML has none, and must match the first render).
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const decks: SavedDeck[] | null = mounted ? readSaved() : null;
  const [pages, setPages] = useState<{ href: string; title: string }[]>([]);
  useEffect(() => {
    keptPages().then(setPages, () => null);
  }, []);
  return (
    <div data-focus-view className="max-w-2xl">
      <FocusChrome />
      <p className="kicker">Old Frame Meta</p>
      <h1 className="mt-1 text-[30px] leading-[1.1] md:text-[36px]">You&apos;re offline: your saved decks</h1>
      <p className="mt-2 text-[16px] text-ink-2">This page isn&apos;t saved in this browser. Your saved decks open in table view without a connection.</p>
      {decks === null ? (
        <p className="mt-4 text-muted">Reading your decks…</p>
      ) : decks.length ? (
        <ul className="mt-4 border-t border-line" aria-label="Saved decks">
          {decks.map((d) => (
            <li key={d.id} className="border-b border-line">
              <a className="flex min-h-12 items-baseline gap-3 py-2 text-[19px] font-semibold hover:underline" href={tableHref(d.hash, d.name)}>
                <span className="min-w-0 flex-1 break-words">{d.name}</span>
                <span className="num shrink-0 text-[14px] font-normal text-muted">
                  {d.format === "oldschool" ? "Old School" : "Premodern"} · {d.main} + {d.side}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-[16px]">No saved decks in this browser. Save one in the deck builder (Save deck) to have it here next time.</p>
      )}
      {pages.length > 0 && (
        <>
          <h2 className="mt-8 text-[22px]">Deck pages you opened</h2>
          <ul className="mt-2 border-t border-line" aria-label="Deck pages kept offline">
            {pages.map((p) => (
              <li key={p.href} className="border-b border-line">
                <a className="flex min-h-11 items-center py-1.5 text-[16px] hover:underline" href={p.href}>
                  {p.title}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-6 flex flex-wrap gap-4 text-[15px]">
        <Link prefetch={false} className="link" href="/">
          Home <Arrow />
        </Link>
        <button type="button" className="cursor-pointer underline underline-offset-[3px]" onClick={() => window.location.reload()}>
          Try again
        </button>
      </p>
    </div>
  );
}
