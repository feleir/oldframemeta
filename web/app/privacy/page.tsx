// /privacy: what the site keeps about its visitors and what it publishes about players, in plain words.
// Removal requests go through the suggestions form on /about: no email address is published here.
import type { Metadata } from "next";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import Section from "@/components/ui/Section";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Old Frame Meta keeps: no accounts, no tracking, no email; saved decks and owned cards stay in your browser. Where the tournament data comes from and how to ask for a name's removal.",
};

const list = "mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-[1.6] text-ink-2";

export default function Privacy() {
  return (
    <article className="measure pt-4 text-[15px]">
      <PageHeader kicker="Privacy" title="Privacy" introClassName="mt-3 text-lead leading-[1.55] text-ink">
        Old Frame Meta keeps as little as it can. There are no accounts, no ads, no tracking cookies and no analytics scripts, and the site never asks for your email.
      </PageHeader>

      <Section id="privacy-browser" title="In your browser" size="flat" className="mt-8">
        <ul className={list}>
          <li>Three cookies remember your choices: the format (Premodern or Old School), the price currency, and whether Collectors&apos; Edition counts.</li>
          <li>
            Your browser&apos;s storage keeps your theme, remembered filters, the deck you were building, saved decks, recent decks and cards you marked as
            owned, so they are there next time. They stay on your device only.
          </li>
          <li>
            The server logs each page view with the page, the time and a short tag that changes every day, so it can count visits without knowing who
            you are.
          </li>
        </ul>
      </Section>

      <Section id="privacy-data" title="Tournament results" size="flat" className="mt-8">
        <p className="mt-2 text-[15px] leading-[1.6] text-ink-2">
          The decks, placings and match records on this site come from results that organisers and players have already published: tcdecks.net, MTGTop8,
          mtgo.com (Magic Online Challenges) and TopDeck.gg. Player names are shown as those sites publish them, next to the deck and a link back to the
          source, unless the site&apos;s owner has corrected one by hand (a misspelling, or a name removed on request). Nothing is added about anyone, and
          TopDeck.gg player ids are replaced by a code that differs at every event, so nobody is followed from one event to the next.
        </p>
        <p className="mt-3 text-[15px] leading-[1.6] text-ink-2">
          <b className="font-semibold text-ink">Want your name removed or corrected?</b> Send a note with{" "}
          <Link className="link" href="/about#about-suggest">
            the suggestions form
          </Link>{" "}
          naming the event or deck. Player-name redactions are stored as SHA-256 hashes (never plaintext names) in{" "}
          <code className="font-mono text-[13.5px]">taxonomy/redactions.csv</code> and applied on every data build; only the site&apos;s owner can update it,
          and each change is logged.
        </p>
      </Section>
    </article>
  );
}
