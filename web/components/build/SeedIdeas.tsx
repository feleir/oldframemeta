"use client";

/**
 * A list started from one card (/build?card=<name>): under the list, the archetypes whose lists play the card
 * (one tap compares with another), and the cards its lists main-deck beside it ("Played alongside") and
 * those that go with it beyond its archetypes ("Beyond its archetype"), as on its card page (lib/queries.ts
 * coPlayed, coPlayedInArchetypes), each one tap to add. Builder fetches the ideas (/api/build/seed).
 *
 *   <SeedIdeas seed={seedData} state="idle" name="Pyrostatic Pillar" arch={base.arch} … onHide={() => setSeed(null)} />
 */
import { useState, type ReactNode } from "react";
import CardLink from "@/components/CardLink";
import { Approx } from "@/components/ui/Glyph";
import { seedCopies } from "@/lib/builder-advice";
import type { CardData, Line } from "@/lib/builder";
import type { SeedData } from "@/lib/builder-advice";
import { pct } from "@/lib/format";
import type { GameFormat } from "@/lib/formats";
import { MIN_LISTS } from "@/lib/thresholds";

const SHOWN = 6;

export default function SeedIdeas({
  name,
  seed,
  state,
  arch,
  lines,
  cards,
  format,
  onArch,
  onAdd,
  onHide,
}: {
  name: string;
  seed: SeedData | null;
  state: "loading" | "error" | "idle";
  arch: string | null;
  lines: Line[];
  cards: Map<string, CardData>;
  format: GameFormat;
  onArch: (slug: string) => void;
  onAdd: (card: { key: string; name: string }, n: number) => void;
  onHide: () => void;
}) {
  const [all, setAll] = useState(false);
  const here = new Set(lines.filter((l) => l.board === "main" && l.qty > 0).map((l) => l.key));
  const lists = seed?.alongside[0]?.lists ?? seed?.beyond[0]?.lists ?? 0;
  const thin = lists < MIN_LISTS;
  const row = (c: { key: string; name: string; with: number; lists: number }, note: ReactNode) => {
    const n = seedCopies(cards.get(c.key) ?? { legality: null, type_line: null });
    return (
      <li key={c.key} className="flex min-h-11 items-center justify-between gap-2 border-b border-line">
        <span className="min-w-0 text-[14px]">
          <CardLink name={c.name} format={format} image={cards.get(c.key)?.image ?? null} className="font-semibold" />{" "}
          <span className="num text-[13px] text-muted">· {note}</span>
        </span>
        {here.has(c.key) ? (
          <span className="shrink-0 text-[13px] text-muted">in the list</span>
        ) : (
          <button type="button" className="btn min-h-11 shrink-0 px-3 text-[13px]" onClick={() => onAdd(c, n)} aria-label={`Add ${n} ${c.name}`}>
            + {n}
          </button>
        )}
      </li>
    );
  };
  return (
    <section aria-labelledby="seed-h" className="panel-thin mt-6 pt-2">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="seed-h" className="font-serif text-[19px] font-semibold">
          Ideas around {name}
        </h3>
        <button type="button" className="btn min-h-11 px-3 text-[14px]" onClick={onHide} aria-label={`Hide the ideas around ${name}`}>
          Hide
        </button>
      </div>
      {state === "loading" && !seed && (
        <p className="text-[15px] text-muted" role="status">
          Reading the lists with {name}…
        </p>
      )}
      {state === "error" && <p className="text-[15px] text-muted">The lists with {name} could not be read just now.</p>}
      {seed && (
        <div className={`text-[14px] ${thin ? "opacity-80" : ""}`}>
          {seed.archetypes.length > 0 ? (
            <>
              <p className="text-ink-2">
                Archetypes whose lists play it, by the share that main-deck it (then those that only sideboard it); the list is compared with the one picked:
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {seed.archetypes.map((a) => (
                  <button
                    key={a.slug}
                    type="button"
                    aria-pressed={arch === a.slug}
                    onClick={() => onArch(a.slug)}
                    className={`min-h-11 rounded-[4px] border px-2.5 text-[13px] ${arch === a.slug ? "border-ink bg-ink text-bg" : "border-line text-ink-2 hover:bg-sunken"}`}
                  >
                    {a.name}{" "}
                    <span className="num">
                      · {(a.main ?? a.playing) > 0 ? `${a.main ?? a.playing} of ${a.lists} main` : `${a.side ?? 0} of ${a.lists} side`}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-muted">No archetype&apos;s lists play it in the range: pick one under Checks to compare with.</p>
          )}
          {thin && lists > 0 && <p className="mt-2 text-[13px] text-muted">Only {lists} lists main-deck it in the range: a hint at most.</p>}
          {seed.alongside.length > 0 && (
            <>
              <h4 className="micro mt-4 mb-1">Played alongside</h4>
              <p className="text-[13px] text-muted">Main-deck cards most over-represented in the {lists} lists that main-deck {name}.</p>
              <ul className="mt-1">
                {(all ? seed.alongside : seed.alongside.slice(0, SHOWN)).map((c) => row(c, `in ${c.with} of ${c.lists} lists (${pct(c.with / c.lists, 0)})`))}
              </ul>
            </>
          )}
          {seed.beyond.length > 0 && (
            <>
              <h4 className="micro mt-4 mb-1">Beyond its archetype</h4>
              <p className="text-[13px] text-muted">
                Cards its lists play more than other lists of the same archetypes without it (the number expected from those in brackets).
              </p>
              <ul className="mt-1">
                {(all ? seed.beyond : seed.beyond.slice(0, SHOWN)).map((c) =>
                  row(
                    c,
                    <>
                      in {c.with} of {c.lists} lists (<Approx />
                      {Math.round(c.expected)} expected)
                    </>,
                  ),
                )}
              </ul>
            </>
          )}
          {(seed.alongside.length > SHOWN || seed.beyond.length > SHOWN) && (
            <button type="button" className="btn btn-sm mt-2" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? "Show fewer" : "Show all"}
            </button>
          )}
          {seed.alongside.length === 0 && seed.beyond.length === 0 && (
            <p className="mt-2 text-muted">Too few lists main-deck {name} in the range to say what goes with it.</p>
          )}
        </div>
      )}
    </section>
  );
}
