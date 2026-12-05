// /about: what the site is, in a screen, and a way to send suggestions. The form posts to
// /api/suggest, which forwards to SUGGESTIONS_WEBHOOK_URL; CONTACT_EMAIL adds a mail link.
// Either can be unset: the page then shows only what is configured.
import type { Metadata } from "next";
import Link from "next/link";
import SuggestionForm from "@/components/SuggestionForm";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";
import { contactEmail } from "@/lib/contact-delivery";
import { dateLabel } from "@/lib/dates";
import { profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { NO_FILTERS, sampleStats } from "@/lib/queries";
import { inFormat } from "@/lib/routes";
import { suggestionsEnabled } from "@/lib/suggest";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "About",
  description:
    "Old Frame Meta shows what is winning in Premodern and Old School Magic: The Gathering, what changed in the lists and what decks cost. Data from tcdecks.net, MTGTop8, mtgo.com and TopDeck.gg.",
};

export default async function About() {
  const format = await currentFormat();
  const all = await sampleStats(NO_FILTERS, null, null).catch(() => null);
  const webhook = suggestionsEnabled();
  const email = contactEmail();

  return (
    <article className="measure pt-4 text-[15px]">
      <PageHeader kicker="About" title="About Old Frame Meta" introClassName="mt-3 text-lead leading-[1.55] text-ink">
        Old Frame Meta shows what is winning in two Magic: The Gathering formats played with old-border cards:{" "}
        <b>Premodern</b> (Fourth Edition to Scourge) and <b>Old School</b> (93/94). It answers two questions: what should
        I play, and what does it cost.
      </PageHeader>

      <Section id="about-what" title="What you get" size="flat" className="mt-8">
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-[1.6] text-ink-2">
          <li>
            <Link className="link" href={inFormat("/", format)}>
              Meta
            </Link>
            : the most played archetypes right now, how each one moved since the previous period, and what a typical list
            costs.
          </li>
          <li>
            <Link className="link" href={inFormat("/archetypes", format)}>
              Archetypes
            </Link>
            : one page per deck with its key cards, how the list changed month by month, the cost to build and recent
            results.
          </li>
          <li>
            <Link className="link" href={inFormat("/rogue", format)}>
              Rogue
            </Link>
            : off-meta decks that made a top 8, with the event size and price you choose.
          </li>
          <li>
            <Link className="link" href={inFormat("/trends", format)}>
              Over time
            </Link>
            : the top archetypes month by month, and two periods compared.
          </li>
          {profile(format).budget && (
            <li>
              <Link className="link" href={inFormat("/budget", format)}>
                Budget
              </Link>
              : the archetypes that fit a price, what makes them expensive, and the cheapest lists that placed.
            </li>
          )}
          {profile(format).xpoints && (
            <li>
              <Link className="link" href={inFormat("/xpoints", format)}>
                X-points
              </Link>
              : where X-point decks spend their ten points.
            </li>
          )}
        </ul>
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          The switch in the header changes format. Every page keeps your range, platform and event-size filters in the
          URL, so a link shows exactly what you saw.
        </p>
      </Section>

      <Section id="about-data" title="Where the numbers come from" size="flat" className="mt-8">
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          Decks and events come from{" "}
          <a className="link" href="https://www.tcdecks.net/">
            tcdecks.net
          </a>{" "}
          and{" "}
          <a className="link" href="https://www.mtgtop8.com/format?f=PREM">
            MTGTop8
          </a>
          ; card data and images from{" "}
          <a className="link" href="https://scryfall.com/">
            Scryfall
          </a>
          ; prices from the{" "}
          <a className="link" href="https://www.cardmarket.com/">
            Cardmarket
          </a>{" "}
          price guide (EUR) and{" "}
          <a className="link" href="https://www.tcgplayer.com/">
            TCGplayer
          </a>{" "}
          market prices via Scryfall (USD). MTGO Challenges come from{" "}
          <a className="link" href="https://www.mtgo.com/decklists">
            mtgo.com
          </a>{" "}
          and paper events run on{" "}
          <a className="link" href="https://topdeck.gg">
            TopDeck.gg
          </a>
          , with every player&apos;s record. Decks are loaded every week and prices every day
          {all?.firstDate ? (
            <>
              ; the data covers {all.decks.toLocaleString("en")} decks from {all.events.toLocaleString("en")} events since{" "}
              {dateLabel(all.firstDate)}
            </>
          ) : null}
          . Most sources publish placings, not match results, so shares describe what does well at events, not everything
          that is played; win rates and matchups come from the events with records (MTGO Challenges and TopDeck.gg). The{" "}
          <Link className="link" href={inFormat("/methodology", format)}>
            methodology
          </Link>{" "}
          page explains the field, the classification and the significance marks.
        </p>
      </Section>

      <Section id="about-open" title="Open source and public dataset" size="flat" className="mt-8">
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          The site, scraper, and archetype taxonomy are open source on{" "}
          <a className="link" href="https://github.com/feleir/oldframemeta" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          . If you want to analyze the metagame without re-scraping upstream sites, you can download the latest
          sanitized{" "}
          <a
            className="link"
            href="https://github.com/feleir/oldframemeta/releases/tag/data-latest"
            target="_blank"
            rel="noopener noreferrer"
          >
            SQLite and CSV dataset
          </a>{" "}
          (updated automatically every three days; player names and raw price feeds are omitted). See the{" "}
          <a
            className="link"
            href="https://github.com/feleir/oldframemeta/blob/main/docs/DATASET.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            dataset schema and query guide
          </a>{" "}
          for table definitions and SQLite, DuckDB, and pandas examples.
        </p>
      </Section>

      <Section id="about-not" title="What it does not do" size="flat" className="mt-8">
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          It doesn&apos;t replace its sources: every deck and event page links back to where it was published. There are
          no accounts and no tracking cookies; your saved decks, owned cards, filter and theme choices stay in your
          browser.
        </p>
      </Section>

      <Section id="about-suggest" title="Suggestions" size="flat" className="mt-8">
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          A deck filed under the wrong archetype, a missing event, a number that looks off, an idea for the site: tell me.
          {email ? (
            <>
              {" "}
              Write to{" "}
              <a className="link" href={`mailto:${email}`}>
                {email}
              </a>
              {webhook ? " or use the form." : "."}
            </>
          ) : null}
        </p>
        {webhook ? (
          <SuggestionForm />
        ) : !email ? (
          <p className="mt-2 text-[15px] text-muted">A contact channel is not set up yet.</p>
        ) : null}
      </Section>
    </article>
  );
}
