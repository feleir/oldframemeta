import Link from "next/link";
import type { Currency } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { currenciesOf, profile, type GameFormat } from "@/lib/formats";
import { currentCE } from "@/lib/mode";
import { LIMITS, staleSources } from "@/lib/health-rules";
import { cardPriceDate, newestEvents, syncedAt } from "@/lib/queries";
import CarryLink from "./CarryLink";
import { NAV_GROUPS } from "./nav";

// The refresh job runs every REFRESH_EVERY_DAYS days (scripts/refresh.sh, default 7); data twice
// that old (lib/health-rules.ts LIMITS.staleDays, the self-check's own limit) means it has failed or
// stopped, and the footer says so, since nothing else on the site would change.

/** Footer: what the site is and when the data was loaded (prices in `currency`), the sections (carrying the tab's filters, CarryLink), the
 *  data pages and the sources, then the "About this data" note and the Fan Content Policy notice.
 *  Almanac style: a 2 px ink rule, mono column heads, ink + underline links. */
export default async function SiteFooter({ format, currency }: { format: GameFormat; currency: Currency }) {
  // A footer must not take the page down with it: on a database error show no dates.
  const synced = await syncedAt().catch(() => null);
  const prices = await cardPriceDate(currency).catch(() => null);
  const stale = synced !== null && synced.daysOld > LIMITS.staleDays;
  // Deck results can stop while the daily price load keeps `synced` fresh: say so per source.
  const staleDecks = stale ? [] : staleSources(await newestEvents(format).catch(() => null));
  const prof = profile(format);
  const ce = await currentCE();
  const os = format === "oldschool"; // the "About this data" wording
  const head = "micro mb-2";
  const item = "flex min-h-8 items-center";
  return (
    <footer className="mt-16 border-t-2 border-rule text-[14px] text-ink-2">
      <div className="mx-auto max-w-6xl px-4 pt-7 pb-10">
        {stale && (
          <p role="status" className="mb-5 border-l-2 border-down bg-down-bg px-3 py-2 text-[14px] text-ink">
            Data last loaded {synced.daysOld} days ago; the weekly refresh may have failed.
          </p>
        )}
        {staleDecks.length > 0 && (
          <p role="status" className="mb-5 border-l-2 border-down bg-down-bg px-3 py-2 text-[14px] text-ink">
            Newest results:{" "}
            {staleDecks.map((e, i) => (
              <span key={e.source}>
                {i > 0 ? "; " : ""}
                {e.source === "mtgtop8" ? "MTGTop8" : "tcdecks.net"} <time dateTime={e.date}>{dateLabel(e.date)}</time> ({e.daysOld} days ago)
              </span>
            ))}
            . Deck results may have stopped updating.
          </p>
        )}
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-[2fr_1fr_1fr_1fr]">
          <div>
            <p className="font-serif text-[21px] leading-tight font-semibold text-ink">Old Frame Meta</p>
            <p className="mt-2 max-w-[42ch]">What wins in Premodern and Old School Magic: The Gathering, from published tournament results, and what the decks cost.</p>
            {synced ? (
              <p className="meta mt-3">
                Data loaded <time dateTime={synced.at}>{dateLabel(synced.at.slice(0, 10))}</time>
                {prices ? (
                  <>
                    {" · "}prices <time dateTime={prices}>{dateLabel(prices)}</time>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
          <nav aria-label="Sections" className="hidden md:block">
            <h2 className={head}>Sections</h2>
            {NAV_GROUPS[format].map((g) => (
              <ul key={g.label} aria-label={g.label} className="mb-2">
                {g.items.map((n) => (
                  <li key={n.href}>
                    <CarryLink className={`link ${item}`} href={n.href} format={format} carry={n.carry !== false}>
                      {n.label}
                    </CarryLink>
                  </li>
                ))}
              </ul>
            ))}
          </nav>
          <div>
            <h2 className={head}>The data</h2>
            <ul className="flex flex-wrap gap-x-4 md:block">
              <li>
                <Link prefetch={false} className={`link ${item}`} href="/methodology">
                  {prof.classified ? "Methodology & classification" : "Methodology"}
                </Link>
              </li>
              <li>
                <Link prefetch={false} className={`link ${item}`} href="/about">
                  About this site
                </Link>
              </li>
              <li>
                <Link prefetch={false} className={`link ${item}`} href="/privacy">
                  Privacy
                </Link>
              </li>
              <li>
                <a
                  className={`link ${item}`}
                  href="https://github.com/feleir/oldframemeta/releases/tag/data-latest"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Public dataset
                </a>
              </li>
              <li>
                <a
                  className={`link ${item}`}
                  href="https://github.com/feleir/oldframemeta"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              </li>
            </ul>
          </div>
          <div>
            <h2 className={head}>Sources</h2>
            <ul className="flex flex-wrap gap-x-4 md:block">
              {[
                { href: "https://www.tcdecks.net/", name: "tcdecks.net", what: prof.sources.includes("MTGTop8") ? "decks" : "decks, events" },
                ...(prof.sources.includes("MTGTop8") ? [{ href: "https://www.mtgtop8.com/format?f=PREM", name: "MTGTop8", what: "decks" }] : []),
                ...(prof.sources.includes("mtgo.com") ? [{ href: "https://www.mtgo.com/decklists", name: "mtgo.com", what: "MTGO Challenges" }] : []),
                ...(prof.sources.includes("TopDeck.gg") ? [{ href: "https://topdeck.gg", name: "TopDeck.gg", what: os ? "paper events" : "paper events, pairings" }] : []),
                ...(prof.xpoints ? [{ href: "https://xpointoldschool.com/", name: "X-point", what: "points" }] : []),
                { href: "https://scryfall.com/", name: "Scryfall", what: "cards, images" },
                { href: "https://www.cardmarket.com/", name: "Cardmarket", what: "EUR prices" },
                ...(currenciesOf(format, ce).includes("usd") ? [{ href: "https://www.tcgplayer.com/", name: "TCGplayer", what: "USD prices" }] : []),
              ].map((x) => (
                <li key={x.name} className={item}>
                  <span>
                    <a className="link" href={x.href}>
                      {x.name}
                    </a>{" "}
                    · {x.what}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-7 space-y-2 border-t border-line pt-4 text-[13px] text-muted [&>p]:max-w-[90ch]">
          {os ? (
            <p>
              <b className="font-semibold text-ink-2">About this data.</b> Old School results from tcdecks.net (each deck and event links back there), mostly each
              event&apos;s top 8; card lists from its deck pages (most played cards where a list is missing). Paper events run on TopDeck.gg
              add the players who entered a list, each matched to the archetype of the most alike tcdecks lists (TopDeck has no labels for them); data
              provided by{" "}
              <a className="link" href="https://topdeck.gg">
                TopDeck.gg
              </a>
              . Rule sets come from event names; points use the current X-point list.
              Prices are each card&apos;s cheapest old-frame printing, Collectors&apos; and International Edition included unless you turn them off next to the prices
              (many events allow them; Power costs a fraction there). Without them, prices are in euros only: TCGplayer has no market price for an original Black Lotus
              or Mox Sapphire. Sources publish <b className="font-semibold text-ink-2">placings, not match results</b>.
            </p>
          ) : (
            <p>
              <b className="font-semibold text-ink-2">About this data.</b> Each deck links back to its source; prices are the Cardmarket price guide (EUR) and
              TCGplayer market prices via Scryfall (USD). Sources publish <b className="font-semibold text-ink-2">placings, not match results</b> (win rates and matchups come from
              MTGO Challenges, where mtgo.com publishes every record, and paper events run on TopDeck.gg: data provided by{" "}
              <a className="link" href="https://topdeck.gg">
                TopDeck.gg
              </a>
              ), and most reported decks are top-8 finishes (
              <a className="link" href="/methodology">
                methodology
              </a>
              ), so shares describe what does well, not everything that is played.
            </p>
          )}
          <p>
            Unofficial Fan Content permitted under the{" "}
            <a className="link" href="https://company.wizards.com/en/legal/fancontentpolicy">
              Fan Content Policy
            </a>
            . Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
          </p>
        </div>
      </div>
    </footer>
  );
}
