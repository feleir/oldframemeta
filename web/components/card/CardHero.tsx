// The top of a card's page: the card image (with its artist and a Scryfall link), the kicker
// (mana cost, type, format), the name, a one-line summary of where it is played, legality in this
// format (Old School: across its rule sets, lib/rulesets.ts cardHeadline), the ledger (play rate,
// change, copies, price) and a line on the other format.
import CardLink from "@/components/CardLink";
import ManaCost from "@/components/ui/ManaCost";
import ChangeChip from "@/components/ui/ChangeChip";
import { Arrow } from "@/components/ui/Glyph";
import CopySummary from "@/components/CopySummary";
import type { CardData } from "@/app/cards/[slug]/_lib/load";
import { productUrl, marketplace } from "@/lib/currency";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { formatLabel, priceBasis } from "@/lib/formats";
import { pct } from "@/lib/format";
import { money } from "@/lib/prices";
import { cardHeadline, cardRulings, ceWords } from "@/lib/rulesets";
import { cardPath } from "@/lib/routes";
import { SITE_URL } from "@/lib/site";
import { ratePct, rateRange, type WinRate } from "@/lib/winrate";
import TopDeckCredit from "@/components/ui/TopDeckCredit";

const LEGAL_WORD: Record<string, string> = { legal: "Legal", banned: "Banned", restricted: "Restricted", not_legal: "Not legal" };
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Played in 31% of Premodern card lists in Aug–Oct 2026, most of all in Burn (100% of its lists) and Zoo (12%)." */
export function cardSentence(d: CardData): string {
  const game = formatLabel(d.format);
  const when = monthRangeLabel(d.f.from, d.f.to);
  if (!d.range.lists) return `No ${game} card lists in ${when}.`;
  if (!d.range.playing) return `Not in any ${game} card list in ${when}.`;
  const top = d.uses.filter((u) => u.arch.id !== null && u.lists >= 5).slice(0, 2);
  const rate = d.range.playing / d.range.lists;
  const main = d.range.main / d.range.playing;
  const board = main >= 0.8 ? ", nearly always main deck" : main <= 0.2 ? ", nearly always in the sideboard" : "";
  const where = top.length
    ? `, most of all in ${top.map((u, i) => `${u.arch.name} (${pct(u.playing / u.lists, 0)}${i === 0 ? " of its lists" : ""})`).join(" and ")}`
    : "";
  return `Played in ${pct(rate, rate < 0.01 ? 1 : 0)} of ${game} card lists in ${when}${board}${where}.`;
}

export default function CardHero({ data }: { data: CardData }) {
  const { card, range, prev, price, currency } = data;
  const game = formatLabel(data.format);
  const legality = data.format === "oldschool" ? card.oldschool : card.premodern;
  const rate = range.lists ? range.playing / range.lists : null;
  const prevRate = prev && prev.lists ? prev.playing / prev.lists : null;
  const lastBan = data.bans[data.bans.length - 1];
  const sentence = cardSentence(data);
  const elsewhere = data.elsewhere;
  const otherLegal = elsewhere?.legality ?? (data.other === "oldschool" ? card.oldschool : card.premodern);
  const summary = [
    `${card.name} (${game}): ${sentence}`,
    price?.cheapest !== null && price?.cheapest !== undefined
      ? `${upperFirst(priceBasis(data.format, data.ce))} ${money(price.cheapest, currency)} on ${marketplace(currency)}.`
      : "",
    `${SITE_URL}${cardPath(card.name, data.format, data.query)}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div className="grid gap-x-10 gap-y-6 md:grid-cols-[220px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)]">
      <figure className="mx-auto w-[200px] max-w-full md:mx-0 md:w-full">
        {card.image_normal ? (
          <img
            src={card.image_normal}
            alt={card.artist ? `${card.name}, art by ${card.artist}` : card.name}
            width={488}
            height={680}
            className="aspect-[488/680] h-auto w-full rounded-[4.75%/3.5%] bg-sunken shadow-sm"
          />
        ) : (
          <div className="flex aspect-[488/680] items-center justify-center rounded-[4px] bg-sunken p-3 text-center text-[14px] text-muted">{card.name}</div>
        )}
        <figcaption className="mt-2 text-[12.5px] leading-[1.45] text-muted">
          {card.artist ? `Art by ${card.artist}. ` : ""}Image from Scryfall, ©Wizards of the Coast.{" "}
          <a
            className="link inline-flex min-h-6 items-center"
            href={`https://scryfall.com/search?q=${encodeURIComponent(`!"${card.name}"`)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Rules text and printings on Scryfall
            <Arrow dir="out" className="ml-0.5 opacity-70" />
          </a>
        </figcaption>
      </figure>

      <section aria-labelledby="card-h" className="min-w-0">
        <p className="kicker flex flex-wrap items-center gap-x-2 gap-y-1">
          {card.mana_cost ? <ManaCost cost={card.mana_cost} size={17} /> : null}
          <span>{[card.type_line, game].filter(Boolean).join(" · ")}</span>
        </p>
        <h1 id="card-h" className="mt-1.5 text-[36px] leading-[1.04] tracking-[-0.02em] break-words md:text-[52px]">
          {card.name}
        </h1>
        <p className="mt-3 max-w-[62ch] text-[15px] leading-[1.5] text-ink-2 md:text-[17px] md:leading-[1.55]">{sentence}</p>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[13.5px]">
          {data.rules ? <RulesTag {...cardHeadline(cardRulings(card.name, data.rules.card?.sets ?? null, data.rules.points))} /> : <LegalTag word={legality} format={game} />}
          {lastBan ? (
            <span className="text-muted">
              {lastBan.change === "banned" ? "Banned" : "Unbanned"} {dateLabel(lastBan.date)}
            </span>
          ) : null}
          {card.reserved ? <span className="text-muted">· Reserved List</span> : null}
        </p>

        <div className="ledger mt-4 md:mt-5" style={{ ["--ledger-cols" as string]: 4 }}>
          <div>
            <p className="micro">Play rate</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{pct(rate, rate !== null && rate < 0.01 ? 1 : 0)}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">
              {range.playing.toLocaleString("en")} of {range.lists.toLocaleString("en")} lists
            </p>
          </div>
          <div>
            <p className="micro truncate">{prev ? `vs ${monthRangeLabel(prev.from, prev.to)}` : "Change"}</p>
            <p className="mt-1.5 text-[19px] leading-[1.15] md:text-[21px]">
              {rate === null || prevRate === null ? <span className="text-muted">–</span> : <ChangeChip delta={rate - prevRate} significant={data.significant} />}
            </p>
            <p className="num mt-1 text-[13.5px] text-muted">{prevRate === null ? "no earlier range" : `was ${pct(prevRate, prevRate < 0.01 ? 1 : 0)}`}</p>
          </div>
          <div>
            <p className="micro">Copies</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">
              {data.mainCopies !== null ? `${data.mainCopies.toFixed(1)}×` : data.sideCopies !== null ? `${data.sideCopies.toFixed(1)}×` : "–"}
            </p>
            <p className="num mt-0.5 text-[13.5px] text-muted">
              {data.mainCopies !== null ? "main deck" : data.sideCopies !== null ? "sideboard" : "when played"}
              {data.mainCopies !== null && data.sideCopies !== null ? ` · ${data.sideCopies.toFixed(1)}× side` : ""}
            </p>
          </div>
          <div>
            {/* Old School names the CE/IE choice the price follows (the header's), as every Old School price does. */}
            <p className="micro">Cheapest{data.profile.collectorsEdition ? `, ${ceWords(data.ce)}` : ""}</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">
              {price?.cheapest !== null && price?.cheapest !== undefined ? (
                <a className="hover:underline" href={productUrl(currency, price.cheapest_product, card.name)} target="_blank" rel="noopener noreferrer">
                  {money(price.cheapest, currency)}
                  <span className="sr-only"> (opens {marketplace(currency)})</span>
                </a>
              ) : (
                "–"
              )}
            </p>
            <p className="mt-0.5 truncate text-[13.5px] text-muted" title={price?.cheapest_set ?? undefined}>
              {price?.cheapest_set ?? marketplace(currency)}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-start gap-2">
          <CopySummary text={summary} />
        </div>

        {elsewhere || (otherLegal && otherLegal !== "not_legal") ? (
          <p className="mt-4 text-[14px] text-ink-2">
            <span className="micro mr-2">{formatLabel(data.other)}</span>
            {LEGAL_WORD[otherLegal ?? ""] ?? "Not legal"}
            {elsewhere && elsewhere.lists > 0 ? (
              <>
                {" "}
                · in {pct(elsewhere.share, elsewhere.share < 0.01 ? 1 : 0)} of lists over the last 12 months ·{" "}
                <CardLink name={card.name} format={data.other} tone="link">
                  {card.name} in {formatLabel(data.other)}
                  <Arrow />
                </CardLink>
              </>
            ) : (
              " · not in its lists over the last 12 months"
            )}
          </p>
        ) : null}
        {data.winRates && <CardWinRates w={data.winRates} />}
      </section>
    </div>
  );
}

/**
 * Decks with a match record (MTGO Challenges, paper events on TopDeck.gg) playing the card against those not
 * playing it (match win rates, lib/winrate.ts), under the page's filters (Platform picks one of the two).
 * It describes the decks that play the card as much as the card, as the methodology says.
 */
function CardWinRates({ w }: { w: NonNullable<CardData["winRates"]> }) {
  const one = (r: WinRate) =>
    r.enough ? (
      <>
        <span className="num font-semibold text-ink">{ratePct(r.p)}</span>{" "}
        <span className="num text-muted">
          ({rateRange(r)}, {r.matches.toLocaleString("en")} matches)
        </span>
      </>
    ) : (
      <span className="num text-muted">
        {r.wins}–{r.losses}, too few matches to read
      </span>
    );
  return (
    <p className="mt-3 text-[14px] leading-[1.5] text-ink-2">
      <span className="micro mr-2">Match records</span>
      <span className="num">
        {w.playing} of {w.decks}
      </span>{" "}
      decks played it; their win rate {one(w.with)}, the other decks&apos; {one(w.without)}.{" "}
      <a className="link text-[13px]" href="/methodology#winrates">
        What it says
      </a>
      <span className="text-[13px] text-muted">
        {" "}
        · MTGO Challenges and paper events; paper: <TopDeckCredit inline />
      </span>
    </p>
  );
}

const TAG = "inline-flex min-h-6 items-center rounded-[3px] border px-2 font-mono text-[11.5px] font-medium tracking-[0.06em] uppercase";
const TONE = { legal: "border-control text-ink-2", restricted: "border-control text-ink", banned: "border-[var(--ban)] text-[var(--ban)]" } as const;

/** Premodern: the format's one legality (Scryfall). */
function LegalTag({ word, format }: { word: string | null; format: string }) {
  const w = word ?? "not_legal";
  const tone = w === "legal" ? TONE.legal : w === "restricted" ? TONE.restricted : TONE.banned;
  return (
    <span className={`${TAG} ${tone}`}>
      {LEGAL_WORD[w] ?? w} in {format}
    </span>
  );
}

/**
 * Old School: one answer across the rule sets (lib/rulesets.ts cardHeadline), or a link to the Rule sets table when
 * they differ; never Scryfall's single legality, which is one variant's and contradicted the table.
 */
function RulesTag({ text, tone }: ReturnType<typeof cardHeadline>) {
  if (tone === "differs")
    return (
      <a href="#rules-h" className={`${TAG} ${TONE.restricted} hover:underline pointer-coarse:min-h-8`}>
        {text}
      </a>
    );
  return <span className={`${TAG} ${TONE[tone]}`}>{text}</span>;
}
