import type { Metadata } from "next";
import { Approx } from "@/components/ui/Glyph";
import PageHeader from "@/components/ui/PageHeader";
import ArticlePart, { type ArticlePartProps } from "@/components/ui/ArticlePart";
import Link from "next/link";
import { CURRENCIES } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { pct } from "@/lib/format";
import { formatLabel } from "@/lib/formats";
import { CONV_COVERAGE, CONV_MIN_ENTRIES, CONV_MIN_PLAYERS } from "@/lib/conversion";
import { currentCurrency, currentFormat } from "@/lib/mode";
import { bans, cardPriceDate, classificationCounts, latestEventDate, matchTotals, NO_FILTERS, recordTotals, sampleStats } from "@/lib/queries";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import { MIN_MATCHES } from "@/lib/winrate";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} methodology`,
    description: `Where the Old Frame Meta numbers for ${game} Magic: The Gathering come from: sources, the field, classification, top-8 bias, significance and prices.`,
  };
}

const METHOD: Record<string, string> = {
  tcdecks: "tcdecks.net's own archetype label",
  label: "MTGTop8 label, where it reliably maps to one archetype",
  alias: "MTGTop8 label via a hand-made alias list (or TopDeck.gg's own label, a hint used when the cards give no clear answer)",
  cards: "the card list (nearest known lists)",
  linked: "the linked tcdecks deck (and for mtgo.com and TopDeck.gg decks, the same player's tcdecks deck in a copy of the event)",
};

export default async function Methodology() {
  const all = await sampleStats(NO_FILTERS, null, null);
  const methods = await classificationCounts();
  const updated = await latestEventDate();
  const currency = await currentCurrency();
  const priced = await cardPriceDate(currency);
  const shown = CURRENCIES.find((c) => c.key === currency) ?? CURRENCIES[0];
  const banList = await bans();
  const [records, matches] = await Promise.all([recordTotals(), matchTotals()]);
  const top8 = all.decks ? all.top8 / all.decks : 0;
  const total = methods.reduce((s, m) => s + m.n, 0);

  return (
    <article className="measure pt-4 text-[15px]">
      <PageHeader kicker="How the numbers work" title="Methodology" introClassName="mt-3 text-lead leading-[1.55] text-ink-2">
        What the numbers on this site mean, where they come from, and where they can mislead you. Figures below are for
        all data ({all.decks.toLocaleString("en")} decks from {all.events.toLocaleString("en")} events,{" "}
        {dateLabel(all.firstDate)} – {dateLabel(all.lastDate)}).
      </PageHeader>

      <nav aria-label="On this page" className="panel-thin my-6 py-3 text-[14px]">
        <p className="micro mb-1">On this page</p>
        <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
          {[
            ["sources", "Sources"],
            ["field", "The field and shares"],
            ["top8", "Top-8 bias"],
            ["leagues", "MTGO leagues"],
            ["classification", "How decks are classified"],
            ["rogue", "Rogue decks"],
            ["changes", "Changes and significance"],
            ["conversion", "Top-8 rate"],
            ["bans", "Ban watch"],
            ["recent", "The current month"],
            ["winrates", "Win rates (MTGO and paper)"],
            ["matchups", "Matchups"],
            ["prices", "Prices"],
            ["filters", "Filters"],
            ["oldschool", "Old School"],
          ].map(([id, label]) => (
            <li key={id}>
              <a className="link inline-block py-0.5" href={`#${id}`}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Part id="sources" title="Sources">
        <p>
          Decks and events come from{" "}
          <a className="link" href="https://www.tcdecks.net/">
            tcdecks.net
          </a>{" "}
          (the community&apos;s reference for Premodern results: events, players, placings) and{" "}
          <a className="link" href="https://www.mtgtop8.com/format?f=PREM">
            MTGTop8
          </a>{" "}
          (placings and card lists), and for the Premodern Challenges on Magic Online,{" "}
          <a className="link" href="https://www.mtgo.com/decklists">
            mtgo.com
          </a>{" "}
          (every player&apos;s list and match record: the win rates below), and for paper events run on it,{" "}
          <a className="link" href="https://topdeck.gg">
            TopDeck.gg
          </a>{" "}
          (every player&apos;s standing and record, most lists, and the round pairings behind the matchups). We use the card lists for statistics (card trends, archetype evolution, prices) and show each deck&apos;s list and each event&apos;s standings on its own page with a link back to its source. Cards and images come from{" "}
          <a className="link" href="https://scryfall.com/">
            Scryfall
          </a>
          , prices from the{" "}
          <a className="link" href="https://www.cardmarket.com/">
            Cardmarket
          </a>{" "}
          price guide (EUR) and{" "}
          <a className="link" href="https://www.tcgplayer.com/">
            TCGplayer
          </a>{" "}
          market prices via Scryfall (USD), and ban-list dates from public announcements ({banList.length} change
          {banList.length === 1 ? "" : "s"} recorded). The latest event in the data is from {dateLabel(updated)}; recent
          months keep filling in as results are posted, so the last month is usually incomplete.
        </p>
      </Part>

      <Part id="field" title="The field and shares">
        <p>
          <b>The field</b> is every tcdecks.net deck plus every MTGTop8 deck that is not the same deck as a tcdecks one
          (we link decks reported on both sites, so each deck counts once). Tcdecks.net supplies{" "}
          {pct(all.tcdecks / all.decks, 0)} of the field. An MTGO Challenge counts once, from mtgo.com, which publishes every
          player&apos;s deck: the copies tcdecks.net and MTGTop8 keep of the same Challenge (same day, same players) are left out of the
          field. A paper event run on TopDeck.gg counts once too, from TopDeck.gg, which has every player: when its organiser also posted it to
          tcdecks.net or MTGTop8 (within a day, the same platform, about the same size, half the players or more in common), that copy is left out,
          and each of its decks lends its archetype to the same player&apos;s TopDeck.gg deck.
        </p>
        <p>
          <b>Share</b> is an archetype&apos;s decks ÷ all decks in the field for the chosen range and filters. We call it
          &quot;share of reported decks&quot; because it is not a share of everyone who played: see the top-8 bias below.
        </p>
        <p>
          <b>Card lists.</b> {pct(all.lists / all.decks, 0)} of decks have a card list here: MTGTop8&apos;s when it has
          the deck (a tcdecks deck uses its linked MTGTop8 list), else the deck&apos;s own page on tcdecks.net, read a batch
          a day, newest decks first, until every deck has one. Card statistics, signature cards and prices come from these
          lists only, and every such number shows how many lists it is based on.
        </p>
      </Part>

      <Part id="top8" title="Top-8 bias">
        <p>
          Most events only publish their top 8, so <b>{pct(top8, 0)} of reported decks are top-8 finishes</b>. Shares
          therefore describe what does well at events, not everything that is played. Sources publish{" "}
          <b>placings, not match results</b>, with two exceptions: MTGO Challenges and paper events on TopDeck.gg, whose match records give the{" "}
          <a className="link" href="#winrates">
            win rates
          </a>
          ; be wary of sites that show win rates without saying where they come from.
        </p>
      </Part>

      <Part id="leagues" title="MTGO leagues">
        <p>
          MTGO leagues publish a sample of 5-0 lists, not standings, yet the source numbers them 1st to 8th &ldquo;of 16
          players&rdquo;. They are <b>{pct(all.leagues / all.decks, 0)} of the field</b>{" "}
          <span className="num">({all.leagues.toLocaleString("en")} decks)</span>. We keep them in the field and in every share
          (they are decks people played and went 5-0 with), but they are <b>not top-8 finishes</b> and have <b>no event size</b>:
          the Top 8 filter, the event-size filter, wins, top-8 counts, the share of the top 8s and the top-8 rate all leave them
          out, and they read &ldquo;5-0 in an MTGO league&rdquo; wherever a placing is shown. An event is a league when its name
          says both &ldquo;MTGO&rdquo; and &ldquo;League&rdquo; (paper leagues with real standings, such as &ldquo;Lega
          Premodern&rdquo;, are not).
        </p>
      </Part>

      <Part id="classification" title="How decks are classified">
        <p>Each deck in the field got its archetype from, in order of preference:</p>
        <ul className="list-disc space-y-1 pl-5">
          {methods.map((m) => (
            <li key={m.method ?? "none"}>
              {m.method ? (METHOD[m.method] ?? m.method) : "no archetype (unclassified)"}:{" "}
              <span className="num">
                {m.n.toLocaleString("en")} decks ({pct(m.n / total)})
              </span>
            </li>
          ))}
        </ul>
        <p>
          When a deck has no usable label, a classifier compares its card list with lists of known archetypes. Tested on{" "}
          <span className="num">12,450</span> decks that appear on both sites (the tcdecks label is the answer), the card
          list alone gets <b>94.1%</b> right and the combined rule we use <b>94.3%</b>. The most common mistakes are between
          close cousins (UW Control vs Landstill, Mono Black vs Pit Rack, Oath vs Oath Ponza). Unclassified decks are listed
          on their own{" "}
          <Link prefetch={false} className="link" href="/archetypes/unclassified">
            archetype page
          </Link>
          .
        </p>
      </Part>

      <Part id="rogue" title="Rogue decks">
        <p>
          An archetype counts as <b>rogue</b> in a range when it has under 1% of the field there, or it is the catch-all
          &ldquo;Rogue&rdquo; archetype, or the deck has no archetype. The{" "}
          <Link prefetch={false} className="link" href="/rogue">
            Rogue page
          </Link>{" "}
          lists their top-8 finishes at events with 32 or more players (16+ and 64+ as options), and the archetypes that were
          under 1% in the previous range of the same length and are growing (10+ decks now).
        </p>
      </Part>

      <Part id="changes" title="Changes and significance">
        <p>
          Changes compare the selected range with the range of the same length just before it (or two ranges you pick on{" "}
          <Link prefetch={false} className="link" href="/trends">
            Trends
          </Link>
          ). A change is shown in <span className="chg chg-up">green</span> or{" "}
          <span className="chg chg-down">red</span> only when a two-proportion
          z-test says it is unlikely to be chance (95% level); otherwise it is{" "}
          <span className="chg chg-flat">grey</span>. With about 6,500 decks in
          three months, a 5% archetype moving by 0.4 points is normal noise. Risers and fallers only include archetypes with
          at least 40 decks across both ranges.
        </p>
        <p>
          Sample sizes are shown next to shares (decks) and next to card statistics (lists). Treat anything based on fewer
          than about 50 decks or 10 lists as anecdotal.
        </p>
      </Part>

      <Part id="conversion" title="Top-8 rate">
        <p>
          Most events publish only their top 8, so &ldquo;top-8 finishes ÷ reported decks&rdquo; is close to 100% for every
          archetype and says nothing. The <b>top-8 rate</b> is read only at events where we have (nearly) every deck: at least{" "}
          {CONV_MIN_PLAYERS} players (so the top 8 is at most half the room), field decks for at least {Math.round(100 * CONV_COVERAGE)}%
          of the players, one deck placed below 8th and no more than 9 top-8 finishes (8, plus a tie or a deck reported twice). A
          tournament reported on both sites counts once. MTGO leagues never count. There, rate = the archetype&apos;s top-8
          finishes ÷ its entries.
        </p>
        <p>
          Each rate comes with a <b>95% Wilson interval</b>, which stays sensible with few entries, and the field&apos;s own rate at
          the same events (about 8 ÷ players; a little higher, since the missing decks are below the top 8). A rate is called above
          or below the field only when its interval leaves the field&apos;s rate out. Under {CONV_MIN_ENTRIES} entries only the sample
          size is shown. This is a measure of results, not of win rates: entries are not matches, and a strong player base can lift
          an archetype as much as its cards. Old School has too few such events, so it shows none.
        </p>
      </Part>

      <Part id="bans" title="Ban watch">
        <p>
          The{" "}
          <Link prefetch={false} className="link" href="/bans">
            Ban watch
          </Link>{" "}
          page compares each ban-list change&apos;s whole months before and after it (up to three a side, the same number on
          each; the announcement month mixes both and is left out). The archetypes listed are those whose lists played the card
          in half or more of their lists before, with at least 10 lists. For them, and for the archetypes on top now, it shows the
          share of the field beside the <b>share of the top-8 finishes</b>, the &ldquo;winners&apos; metagame&rdquo; ban
          announcements discuss. The two differ partly because some archetypes are played more at events that publish only a top
          8; the top-8 rate above is the cleaner read of how well a deck converts. Changes use the same two-proportion test as
          everywhere.
        </p>
      </Part>

      <Part id="recent" title="The current month">
        <p>
          Results keep arriving for weeks after an event. While the data&apos;s last month is still under way (the data was loaded
          before it ended), pages say so: ranges ending there read &ldquo;Nov (so far)&rdquo;, the share charts draw that month
          as a hollow dot, and the Over time panels shade it and print the last whole month&apos;s share instead. Shares within
          it are comparable to other months (they are shares, not counts), but rest on fewer decks, which the significance tests
          already take into account.
        </p>
      </Part>

      <Part id="winrates" title="Win rates (MTGO and paper)">
        <p>
          <b>Sources.</b> Two sources publish <b>every player&apos;s</b> match record, not only the top 8: Magic Online, for every Premodern
          Challenge on{" "}
          <a className="link" href="https://www.mtgo.com/decklists">
            mtgo.com
          </a>
          , and{" "}
          <a className="link" href="https://topdeck.gg">
            TopDeck.gg
          </a>
          , which runs paper tournaments for many organisers and publishes their standings, lists and round pairings.
          {records?.mtgo ? (
            <>
              {" "}
              MTGO: <span className="num">{records.mtgo.matches.toLocaleString("en")}</span> matches from{" "}
              <span className="num">{records.mtgo.decks.toLocaleString("en")}</span> decks at{" "}
              <span className="num">{records.mtgo.events.toLocaleString("en")}</span> Challenges, {dateLabel(records.mtgo.firstDate)} –{" "}
              {dateLabel(records.mtgo.lastDate)}.
            </>
          ) : null}
          {records?.paper ? (
            <>
              {" "}
              Paper: <span className="num">{records.paper.matches.toLocaleString("en")}</span> decided matches (and{" "}
              <span className="num">{records.paper.draws.toLocaleString("en")}</span> draws) from{" "}
              <span className="num">{records.paper.decks.toLocaleString("en")}</span> decks at{" "}
              <span className="num">{records.paper.events.toLocaleString("en")}</span> events, {dateLabel(records.paper.firstDate)} –{" "}
              {dateLabel(records.paper.lastDate)}.
            </>
          ) : null}{" "}
          They are the only results here with match records; every other number on the site comes from placings.
        </p>
        <p>
          <b>Which events.</b> An MTGO Challenge counts when mtgo.com publishes every player&apos;s record. A paper event counts when TopDeck.gg
          gives every player a record and at least 80% of them a list (so most of the decks have an archetype), and its records add up (every win
          has its loss). Paper events with fewer lists, or only on tcdecks.net and MTGTop8, have placings only.
        </p>
        <p>
          <b>What is counted.</b> Win rate = an archetype&apos;s match wins ÷ (wins + losses), over its decks in the chosen range: Swiss rounds
          and the top-cut playoff alike, on both platforms. Byes are not counted (neither source counts them as matches). <b>Draws are left out</b>
          {" "}(TopDeck.gg records them; MTGO has none): a drawn match adds neither a win nor a loss, rather than half of each. A player who drops
          simply stops adding matches. Games within a match are not used.
        </p>
        <p>
          <b>MTGO, paper, or both.</b> With the Platform filter on All, a win rate adds both platforms together; MTGO or Paper shows that
          platform alone, and the archetype pages and the Archetypes table&apos;s tooltips show both apart. The other filters apply too (range,
          event size, region).
        </p>
        <p>
          <b>Uncertainty.</b> Each rate comes with a 95% Wilson interval and the number of matches it rests on. With 100
          matches the interval is about ±10 points, with 400 about ±5. Under {MIN_MATCHES} matches the rate is greyed out
          and not compared with 50%. A rate is called above or below 50% only when its whole interval is.
        </p>
        <p>
          <b>No top-finisher bias.</b> Because every deck is published, not just the top 8, these rates are not skewed
          toward decks that did well. A Challenge 32 with more than 32 players publishes only its top 32, so its records
          are left out of the win rates (its decks still count in the shares). MTGO&apos;s Challenge field is a few dozen regulars, though, so a strong player on one
          deck moves its rate; most paper events with records are in the United States and Germany (TopDeck.gg is used more there), so the paper rates say most about those scenes.
        </p>
        <p>
          <b>Mirrors pull toward 50%.</b> A mirror match counts as one win and one loss for the same archetype. A popular archetype plays more
          mirrors, which pulls its rate toward 50%; its rate against the rest of the field is further from 50% than shown. The{" "}
          <a className="link" href="#matchups">
            matchups
          </a>{" "}
          show it against each archetype apart, where the pairings are published.
        </p>
        <p>
          <b>MTGO is not paper.</b> The Challenges are online, best-of-three, with MTGO&apos;s card pool and players; what
          wins there need not win at a paper event. The card pages show the win rate of decks playing a card
          against those that do not, which says as much about the decks that play it as about the card.
        </p>
        <TopDeckCredit />
      </Part>

      <Part id="matchups" title="Matchups">
        <p>
          The{" "}
          <Link prefetch={false} className="link" href="/matchups">
            Matchups
          </Link>{" "}
          page shows how the ten archetypes with the most matches in the range fare against each other, and each archetype page its best and
          worst matchups. They come from <b>round pairings</b>, which only TopDeck.gg publishes (mtgo.com gives records but not who played whom),
          so they are <b>paper events only</b>.
          {matches ? (
            <>
              {" "}
              The data has <span className="num">{matches.matches.toLocaleString("en")}</span> matches at{" "}
              <span className="num">{matches.events.toLocaleString("en")}</span> events, {dateLabel(matches.firstDate)} – {dateLabel(matches.lastDate)}
              ; <span className="num">{matches.known.toLocaleString("en")}</span> ({pct(matches.known / matches.matches, 0)}) are between two decks with
              an archetype, the ones that count (a deck without a list usually has none).
            </>
          ) : null}
        </p>
        <p>
          <b>A cell</b> is the row archetype&apos;s match wins ÷ (wins + losses) against the column archetype, with its 95% Wilson interval and the
          number of matches, counted as the win rates are: draws left out, top-cut matches the same as Swiss rounds, byes never. Under 10 matches
          a cell shows only its count, greyed. A rate is in semibold on a tint only when its interval leaves 50% out. The diagonal is the{" "}
          <b>mirror</b>: always one win and one loss for the archetype, so it shows how often it happened, not a rate. The range and the event
          filters (platform, size, region) apply; Top 8 does not, since a match is not a placing.
        </p>
        <p>
          <b>Read with care.</b> Matchups rest on far fewer matches than shares rest on decks: most cells have tens of matches, so intervals of ±15
          points are normal. Players pick decks they are good with, and better players win more with whatever they play, so a cell measures these
          decks in these hands, not the cards alone.
        </p>
        <TopDeckCredit />
      </Part>

      <Part id="prices" title="Prices">
        <p>
          Prices are shown in {shown.short} ({shown.marketplace}; latest: {dateLabel(priced)}); the Prices menu in the
          header switches between EUR and USD. They are two markets, not a conversion: reserved-list and old staples
          cost far more in the US while commons cost about the same, so each currency picks its own cheapest printing.
          EUR prices refresh daily from the Cardmarket price guide; USD prices refresh weekly with the rest of the data
          (the price cadence is configurable, separately from the deck refresh).
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>EUR</b>: the Cardmarket price guide. A printing&apos;s price is its Cardmarket <b>trend</b> (what copies
            actually sell for); a printing with no trend only counts when no printing has one, and then its lowest
            listing is used. We use the trend rather than the lowest listing because the lowest listing is often a
            damaged or foreign copy and made some competitive lists look like they cost under €10. A trend under half
            the lowest listing is not a price anyone can buy at (a rare promo&apos;s few old sales), so that printing
            counts at its lowest listing, and a printing with no copy listed at all is never the cheapest. The
            guide&apos;s own 30-day averages give the &quot;prices to watch&quot; from the first day; card pages chart the
            cheapest printing&apos;s price from the daily guide (daily for six weeks, weekly before).
          </li>
          <li>
            <b>USD</b>: TCGplayer <b>market prices</b> (sales-based, non-foil) as published daily by Scryfall. Scryfall
            describes its bulk prices as estimates, meant to track trends or give a general idea of a card&apos;s value,
            with no guarantee; that is how this site uses them. Scryfall carries no 30-day average, so the USD
            &quot;prices to watch&quot; compare the site&apos;s own weekly snapshots a month apart and appear once a month of
            them exists.
          </li>
          <li>
            <b>Cheapest printing</b>: the tournament-legal paper printing with the lowest price in the chosen currency.{" "}
            <b>Every &quot;price to build&quot; on this site uses it</b>: median list prices, cost drivers, cheapest top-8
            lists.
          </li>
          <li>
            <b>Original printing</b>: the price of the card&apos;s first printing (the one whose image we show). Useful for
            collectors; never used for deck totals.
          </li>
        </ul>
        <p>
          A list&apos;s price is the sum of copies × price over main deck and sideboard. An archetype&apos;s price is the median of
          its lists in the range. The <b>cost driver</b> is the card with the largest part of what a <b>list near the median</b> costs:
          copies × price over the archetype&apos;s lists near the median, those priced within 25% of its median list. That keeps a
          dearer build (Gro-A-Tog lists with Mox Diamond, at ten times the median) from making its expensive card
          &quot;most of the cost&quot; of a deck most players build for a tenth of it. Basic lands and a few unmatched cards have no price; list prices that
          miss a card are shown with <Approx label="an approximately-equal sign" />. Trend views (the evolution table, What changed) leave basic lands out.
        </p>
      </Part>

      <Part id="filters" title="Filters">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>Range</b>: whole months, by event date. The default is the last 3 months with data.
          </li>
          <li>
            <b>Platform</b>: MTGTop8 tags MTGO events; its untagged events count as paper (webcam events count as paper).
          </li>
          <li>
            <b>Event size</b>: keeps events with at least N players. MTGTop8-only events have no player count, and MTGO
            leagues no real one (&ldquo;of 16&rdquo;), so both drop out when a size is set.
          </li>
          <li>
            <b>Top 8</b>: only decks that finished in the top 8. Since most decks already are, it changes less than you
            might expect. MTGO league lists are not finishes, so they drop out.
          </li>
        </ul>
        <p>All filters live in the URL, so any view can be shared or cited as a link.</p>
      </Part>

      <Part id="oldschool" title="Old School">
        <p>
          The format switch in the header (Premodern | Old School) shows the same pages for Old School 93/94. Results come from tcdecks.net and
          TopDeck.gg (MTGTop8 has no Old School format); tcdecks.net lists mostly each event&apos;s top 8. Archetypes are the source&apos;s own labels. The default range is the
          last 12 months, because there are far fewer events.
        </p>
        <p>
          <b>Rule sets</b> come from the event name: X-point (a 10-point budget on Atlantic rules), Eternal Central, Atlantic, Swedish, and
          &ldquo;other&rdquo; for local rule sets (LCOS, Molins, Madrid, Paladin…) or names that do not say. 7-Points Singleton events are left
          out, and so are events tcdecks lists twice (same date, same players).
        </p>
        <p>
          <b>Card lists</b> come from tcdecks.net and TopDeck.gg (main deck and sideboard), so key cards, What changed, the list over
          time and the card filters work as in Premodern for decks with a list. An archetype has a few lists a month, so the list over time
          goes by quarter (or year), and What changed compares the earliest, middle and latest third of an archetype&apos;s lists over the last
          five years: a card must move by 15 points or more, beyond normal variation (a two-proportion test), and an archetype needs 30 lists
          over 6 quarters or more. Card names are matched to Scryfall&apos;s cards.
        </p>
        <p>
          <b>Prices</b> work as in Premodern, with one rule more: a card&apos;s cheapest printing is its cheapest <i>old-frame</i> one (the
          printings Scryfall lists as legal in Old School: Alpha to the early 2000s, Revised, Fourth Edition and Chronicles included), from the
          Cardmarket price guide or TCGplayer. By default Collectors&apos; and International Edition count too: they are not tournament legal by
          Wizards&apos; rules, but many Old School events allow them, and Power costs a fraction there (a Black Lotus about €2,800 instead of
          €14,000; the median list about €10,000 instead of €36,000). The &ldquo;CE/IE&rdquo; choice next to the prices turns them
          off; prices are then in euros only, because TCGplayer has no market price for an original Black Lotus or Mox Sapphire, which most
          lists play. Swedish rules allow original printings only, so a Swedish deck costs more than shown. Budget works as in Premodern, with budgets of €2,500 to €15,000, archetypes with 8 or more
          priced lists, and the cheapest top-8 lists from events of 24 or more players.
        </p>
        <p>
          <b>X-points</b> use the current X-point list (xpointoldschool.com) and only X-point events since January 2026. A deck&apos;s points =
          copies × points over its main deck and sideboard; per archetype, the average over its lists. A list over 10 points is shown as a data
          check (another points list at that event, or an error in the list). Events without lists use the most played cards for their date
          instead: points per card and per event, not per deck.
        </p>
      </Part>
    </article>
  );
}

/** A part of this page: `id` on the section (the in-page links), `h-<id>` on its heading. */
/** The methodology's parts, each with room below it. */
const Part = (p: ArticlePartProps) => <ArticlePart className="mb-8" {...p} />;
