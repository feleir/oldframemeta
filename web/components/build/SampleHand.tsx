"use client";

/**
 * "Sample hand" under the builder's list: a fold that deals seven cards from the main deck (lib/builder-hand.ts),
 * with a London mulligan (seven new cards, then one tapped onto the bottom per mulligan) and "Draw a card". All in
 * the browser; nothing is dealt until asked (no random numbers at render, so server and browser agree). Card images
 * when the builder knows them (the search's small image), else the names.
 *
 *   <SampleHand lines={lines} cards={cardMap} />
 */
import { useState } from "react";
import { cardSrcSet } from "@/lib/card-image";

// The hand's card width (3 across on phones, 4 from 640 px, 7 from 1024 px in the builder column).
const HAND_SIZES = "(min-width: 1024px) 110px, (min-width: 640px) 22vw, 31vw";
import type { CardData, Line } from "@/lib/builder";
import { deal, draw, library, mulligan, toBottom, type Hand } from "@/lib/builder-hand";

const btn = "btn min-h-11 px-3 text-[14px] md:min-h-9 disabled:opacity-50";

export default function SampleHand({ lines, cards }: { lines: Line[]; cards: Map<string, CardData> }) {
  const [hand, setHand] = useState<Hand | null>(null);
  const deck = library(lines);
  const fresh = () => setHand(deal(deck, Math.random));
  const size = hand ? hand.hand.length : 0;
  return (
    <details className="plain mt-6 rounded-[4px] border border-line px-3 py-1" onToggle={(e) => {
        if (e.currentTarget.open && !hand && deck.length) fresh();
      }}>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Sample hand</summary>
      <div className="pb-3">
        {!deck.length ? (
          <p className="text-[15px] text-muted">Add cards to the main deck to draw a hand.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={fresh}>
                New hand
              </button>
              <button
                type="button"
                className={btn}
                disabled={!hand || hand.mulligans + 1 >= Math.min(7, deck.length)}
                onClick={() => hand && setHand(mulligan(hand, Math.random))}
              >
                Mulligan
              </button>
              <button type="button" className={btn} disabled={!hand || hand.bottom > 0 || !hand.library.length} onClick={() => hand && setHand(draw(hand))}>
                Draw a card
              </button>
              {hand && (
                <span className="num text-[13.5px] text-muted" role="status">
                  {hand.mulligans ? `Mulligan ${hand.mulligans} · ` : ""}
                  {size} in hand · {hand.library.length} in library{hand.drawn ? ` · ${hand.drawn} drawn` : ""}
                </span>
              )}
            </div>
            {hand && hand.bottom > 0 && (
              <p className="mt-2 border-l-2 border-rule bg-sunken px-3 py-1.5 text-[14px] text-ink" role="status">
                London mulligan: tap {hand.bottom === 1 ? "a card" : `${hand.bottom} cards`} to put on the bottom of your library.
              </p>
            )}
            {hand && (
              <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7" aria-label="Your hand">
                {hand.hand.map((c, i) => {
                  const data = cards.get(c.key);
                  const name = data?.name ?? c.name;
                  const face = data?.thumb ? (
                    <img {...cardSrcSet(data.thumb)} sizes={HAND_SIZES} alt={name} loading="lazy" className="aspect-[488/680] w-full rounded-[4.5%] bg-sunken object-cover" />
                  ) : (
                    <span className="flex aspect-[488/680] w-full items-center justify-center rounded-[4.5%] border border-line bg-sunken p-2 text-center text-[13px] leading-snug text-ink">
                      {name}
                    </span>
                  );
                  const late = i >= size - hand.drawn;
                  return (
                    <li key={c.id} className="min-w-0">
                      {hand.bottom > 0 ? (
                        <button type="button" onClick={() => setHand(toBottom(hand, i))} className="block w-full cursor-pointer rounded-[4.5%] hover:opacity-80" aria-label={`Put ${name} on the bottom`}>
                          {face}
                        </button>
                      ) : (
                        face
                      )}
                      <span className={`mt-0.5 block truncate text-[12px] ${late ? "font-semibold text-ink" : "text-muted"}`} title={name}>
                        {late ? `Drawn: ${name}` : name}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </details>
  );
}
