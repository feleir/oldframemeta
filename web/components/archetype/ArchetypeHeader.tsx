// The top of the archetype page: context bar, breadcrumb, then the hero (kicker with swatch, mana
// symbols, type and variant; the name; the one-liner; the ledger of share, change, results and
// median list; Copy summary) beside the key cards (`.arch-top` in app/globals.css).
import Link from "next/link";
import CardLink from "@/components/CardLink";
import FilterBar from "@/components/FilterBar";
import Breadcrumb from "@/components/ui/Breadcrumb";
import { Arrow } from "@/components/ui/Glyph";
import type { ArchetypeData } from "@/app/archetypes/[slug]/_lib/load";
import CopySummary from "@/components/CopySummary";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { archetypePath, buildPath } from "@/lib/routes";
import { SITE_URL } from "@/lib/site";
import { DIFFICULTY, guideFor } from "@/lib/archetype-guides";
import { describeArchetype } from "@/lib/describe";
import { describeFilters, filtersQuery } from "@/lib/filters";
import { formatLabel, priceBasis, profile } from "@/lib/formats";
import { pct, plural } from "@/lib/format";
import ChangeChip from "@/components/ui/ChangeChip";
import { money } from "@/lib/prices";
import { ceWords, priceMismatchNote } from "@/lib/rulesets";
import ConversionLine from "./ConversionLine";
import { MIN_MATCHES, ratePct, rateRange, vs50Words, type WinRate } from "@/lib/winrate";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import { Pips } from "./ui";
import { cardSrcSet } from "@/lib/card-image";

// The key cards' rendered width (the grid below): a third of the column on phones, a sixth from 768 px, a third
// of the ~400 px side column from 1024 px. The browser picks Scryfall's small (146 w) or normal (488 w) file from it.
const KEY_CARD_SIZES = "(min-width: 1024px) 125px, (min-width: 768px) 16vw, 31vw";

// Scryfall asks for the artist's name next to art crops; the data has it once a load made after
// the scraper learnt the column (null until then, and the credit falls back to Scryfall).
const credit = (c: { name: string; artist: string | null }) => `${c.name}${c.artist ? `, art by ${c.artist}` : ""} (Scryfall)`;

export default function ArchetypeHeader({ data }: { data: ArchetypeData }) {
  const { arch, f } = data;
  return (
    <div>
      <FilterBar path={archetypePath(arch.slug)} filters={f} months={data.allMonths} />
      {/* Back to the list with the same filters. */}
      <Breadcrumb items={[{ label: "Archetypes", href: `/archetypes?${filtersQuery(f)}` }, { label: arch.name }]} className="mb-2 md:mb-3" />
      <div className={`arch-top${data.keyCards.length ? "" : " arch-top-solo"}`}>
        <Hero data={data} />
        <KeyCards data={data} />
      </div>
    </div>
  );
}

function Hero({ data }: { data: ArchetypeData }) {
  const { arch, f, share, cost, keyCard } = data;
  const art = keyCard?.image_normal?.replace("/normal/", "/art_crop/") ?? null;
  const decksN = data.rangeDecks.length;
  const game = formatLabel(data.format);
  const guide = guideFor(data.format, arch.slug); // "How it plays" (lib/archetype-guides.ts)
  const about = describeArchetype({
    summary: arch.summary,
    colors: data.colors,
    macro: arch.macro,
    keyCards: data.keyCards.map((k) => k.card.name),
    name: arch.name,
    lists: data.rangeLists,
  });
  const showAbout = arch.id !== null && !!about.text && data.rangeLists > 0;
  const summaryText = [
    `${arch.name}: ${share.rank ? `#${share.rank} in ${game}, ` : ""}${pct(share.share)} of decks in ${monthRangeLabel(f.from, f.to)}` +
      `${share.change !== null ? ` (${Math.abs(share.change) < 0.05 ? "±0.0" : `${share.change > 0 ? "+" : "−"}${Math.abs(share.change).toFixed(1)}`} pts)` : ""}` +
      `${cost.median !== null ? `, median list ${money(cost.median, data.currency)}` : ""}.`,
    arch.id !== null && data.rangeLists > 0 ? about.text : "",
    data.keyCards.length ? `Key cards: ${data.keyCards.map((k) => k.card.name).join(", ")}.` : "",
    `${SITE_URL}${archetypePath(arch.slug, data.query)}`,
  ]
    .filter(Boolean)
    .join("\n");
  const prevRange = share.prevLabel ? (share.prevLabel.split("..") as [string, string]) : null;
  const priced = cost.median !== null;
  // Old School archetypes are the source's labels, with no macro type or variant names (lib/formats.ts `classified`).
  const kicker = [data.profile.classified ? (arch.macro ?? "unclassified") : null, data.subLabel, game].filter(Boolean) as string[];

  return (
    <section aria-labelledby="arch-h" className="arch-hero min-w-0">
      {/* Kicker, then the name with the signature art crop beside it (`.arch-name`): a small crop
          beside the name on phones, so the first screen has card art without the kicker losing
          width; from 768 px the crop (116 × 84) sits beside both. */}
      <div className={`arch-name${art ? "" : " arch-name-solo"}`}>
        {art ? (
          <div
            role="img"
            aria-label={`${keyCard!.name} (art${keyCard!.artist ? ` by ${keyCard!.artist}` : ""})`}
            title={credit(keyCard!)}
            className="arch-name-art h-[40px] w-[56px] rounded-[3px] bg-sunken bg-cover bg-center md:h-[84px] md:w-[116px] md:rounded-[4px]"
            style={{ backgroundImage: `url(${art})` }}
          />
        ) : null}
        {/* Inline, and the swatch, symbols and first label never part: a narrow screen wraps the
            label words, never the symbols away from them. */}
        <p className="kicker">
          <span className="whitespace-nowrap">
            <ArchetypeSwatch name={arch.name} className="mr-2" />
            {data.colors.length ? (
              <span className="mr-2">
                <Pips colors={data.colors} />
              </span>
            ) : null}
            {kicker[0]}
            {kicker.length > 1 ? " ·" : ""}
          </span>
          {kicker.length > 1 ? ` ${kicker.slice(1).join(" · ")}` : ""}
        </p>
        <h1 id="arch-h" className="text-[40px] leading-[1.02] tracking-[-0.02em] break-words md:text-[60px]">
          {arch.name}
        </h1>
      </div>
      {showAbout && (
        <p
          className="mt-3 max-w-[62ch] text-[15px] leading-[1.5] text-ink-2 md:text-[17px] md:leading-[1.55]"
          title={about.curated ? undefined : "Written from the card lists: colours, type and the cards that define it"}
        >
          {about.text}
        </p>
      )}
      {guide && (
        <details className="plain group mt-2 max-w-[62ch] text-[15px] text-ink-2">
          <summary className="flex min-h-10 cursor-pointer items-center gap-2 font-semibold text-ink">
            How it plays <span className="meta font-normal">· {DIFFICULTY[guide.difficulty]}</span>
          </summary>
          <dl className="mt-1 grid gap-y-1.5 pb-1 leading-[1.5]">
            <div>
              <dt className="inline font-semibold text-ink">The plan: </dt>
              <dd className="inline">{guide.plan}</dd>
            </div>
            <div>
              <dt className="inline font-semibold text-ink">How it wins: </dt>
              <dd className="inline">{guide.wins}</dd>
            </div>
            <div>
              <dt className="inline font-semibold text-ink">Watch out for: </dt>
              <dd className="inline">{guide.watch}</dd>
            </div>
          </dl>
          <p className="meta text-[12.5px]">
            A short hand-written note.{" "}
            <Link prefetch={false} href="/guide" className="link">
              New to Premodern? Start here
            </Link>
          </p>
        </details>
      )}
      {arch.id === null && (
        <p className="mt-3 max-w-[62ch] text-[15px] text-ink-2">
          Decks with no archetype: their source label didn&apos;t map to a known archetype and their card list didn&apos;t match one closely enough.
          They still count in the field.
        </p>
      )}

      <div className="ledger mt-4 md:mt-5" style={{ ["--ledger-cols" as string]: priced ? 4 : 3 }}>
        <div>
          <p className="micro">Share</p>
          <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{pct(share.share)}</p>
          <p className="mt-0.5 text-[13.5px] text-muted">
            of decks{share.rank ? <span className="num"> · #{share.rank} of {share.of}</span> : null}
          </p>
        </div>
        <div>
          <p className="micro truncate">{prevRange ? `vs ${monthRangeLabel(prevRange[0], prevRange[1])}` : "Change"}</p>
          <p className="mt-1.5 text-[19px] leading-[1.15] md:text-[21px]">
            {share.change === null ? (
              <span className="text-muted">–</span>
            ) : (
              <ChangeChip delta={share.change / 100} significant={share.significant} />
            )}
          </p>
          <p className="mt-1 text-[13.5px] text-muted">
            {share.change === null ? (
              "no earlier range"
            ) : (
              <>
                <span className="num">was {pct(share.prev)}</span>
                {/* ChangeChip already tells screen readers whether the move is significant. */}
                <span aria-hidden="true" className="max-sm:hidden">
                  {" "}
                  · {share.significant ? "beyond" : "within"} normal variation
                </span>
              </>
            )}
          </p>
        </div>
        <div>
          <p className="micro">Results</p>
          <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{decksN.toLocaleString("en")}</p>
          <p className="mt-0.5 text-[13.5px] text-muted">
            <span className="num">{plural(data.wins, "event win")}</span> · {monthRangeLabel(f.from, f.to)}
          </p>
        </div>
        {priced && (
          <div>
            {/* Old School names the CE/IE choice the median follows (the header's select), as every Old School total does. */}
            <p className="micro" title={profile(data.format).collectorsEdition ? `At the ${priceBasis(data.format, data.ce)}` : undefined}>
              Median list{profile(data.format).collectorsEdition ? `, ${ceWords(data.ce)}` : ""}
              {priceMismatchNote(data.f.rules) ? " · not Swedish printings" : ""}
            </p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{money(cost.median, data.currency)}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">
              80% cost {money(cost.p10, data.currency)}–{money(cost.p90, data.currency)}
            </p>
          </div>
        )}
      </div>
      {arch.id !== null && <ConversionLine c={data.conversion} field={data.conversionField} />}

      {data.winRate && <WinRateLine w={data.winRate} split={data.winRateSplit} platform={data.f.platform} />}

      <div className="mt-4 flex flex-wrap items-start gap-2">
        {/* The deck builder on a copy of the typical list: only where there are lists to copy and compare with. "Open in
            builder", the same words as on deck pages, Build it in steps and Your cards (it was "Edit a copy" on deck pages). */}
        {data.hasLists && arch.id !== null && (
          <Link prefetch={false} href={buildPath(arch.slug, data.query)} className="btn btn-primary min-h-10 px-3.5 text-[14px]">
            Open in builder <Arrow />
          </Link>
        )}
        <CopySummary text={summaryText} />
      </div>
    </section>
  );
}

/**
 * The archetype's match win rate in the range (lib/winrate.ts): MTGO Challenges and paper events on
 * TopDeck.gg, together under no platform filter, with each platform's apart when both have matches. The
 * rate, its 95% interval and matches, and how it compares with 50%; under MIN_MATCHES matches only the
 * record, as too few to read. TopDeck's credit when paper matches are in it.
 */
function WinRateLine({ w, split, platform }: { w: WinRate; split: ArchetypeData["winRateSplit"]; platform: string }) {
  const both = !!split?.mtgo && !!split?.paper;
  const paper = platform === "paper" || (platform === "all" && !!split?.paper);
  const what =
    platform === "mtgo" || (platform === "all" && !split?.paper) ? "MTGO Challenge win rate" : platform === "paper" || !split?.mtgo ? "Paper win rate" : "Match win rate";
  const part = (label: string, r: WinRate) => (
    <span className="num">
      {label} {r.enough ? ratePct(r.p) : `${r.wins}–${r.losses}`} <span className="text-muted">({r.matches.toLocaleString("en")} matches)</span>
    </span>
  );
  return (
    <p className="mt-3 max-w-[62ch] text-[14px] leading-[1.5] text-ink-2">
      <span className="font-semibold text-ink">{what}</span>{" "}
      {w.enough ? (
        <>
          <span className="num font-semibold text-ink">{ratePct(w.p)}</span>{" "}
          <span className="num">
            (95% interval {rateRange(w)}, {w.wins}–{w.losses} in {w.matches.toLocaleString("en")} matches)
          </span>
          : {vs50Words(w)}.
        </>
      ) : (
        <span className="text-muted">
          <span className="num">
            {w.wins}–{w.losses}
          </span>{" "}
          in {w.matches} {w.matches === 1 ? "match" : "matches"}: too few to read a win rate (under {MIN_MATCHES}).
        </span>
      )}
      {both ? (
        <>
          {" "}
          <span className="text-[13px]">
            {part("MTGO", split!.mtgo!)} · {part("paper", split!.paper!)}.
          </span>
        </>
      ) : null}{" "}
      <Link prefetch={false} href="/methodology#winrates" className="link text-[13px]">
        What it counts
      </Link>
      {paper ? (
        <span className="text-[13px] text-muted">
          {" "}
          · Paper: <TopDeckCredit inline />
        </span>
      ) : null}
    </p>
  );
}

/** Key cards: a 3 x 2 grid of card images with share of lists and copies (6 across on tablets). */
function KeyCards({ data }: { data: ArchetypeData }) {
  if (!data.keyCards.length) return null;
  const artists = [...new Set([data.keyCard, ...data.keyCards.map((k) => k.card)].map((c) => c?.artist).filter((a): a is string => !!a))];
  return (
    <section aria-labelledby="keys-h" className="arch-keys min-w-0 border-t-2 border-rule pt-3 lg:border-t-0 lg:pt-1">
      <h2 id="keys-h" className="kicker mb-2.5">
        Key cards
        <span className="normal-case tracking-normal"> · share of lists, copies when played</span>
      </h2>
      <ul className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:gap-x-3 md:grid-cols-6 lg:grid-cols-3">
        {data.keyCards.map((k) => (
          <li key={k.card.oracle_id} className="min-w-0">
            <CardLink name={k.card.name} format={data.format} image={k.card.image_normal} tone="block" title={credit(k.card)}>
              {k.card.image_normal ? (
                <img
                  {...cardSrcSet(k.card.image_normal)}
                  sizes={KEY_CARD_SIZES}
                  alt={k.card.artist ? `${k.card.name}, art by ${k.card.artist}` : k.card.name}
                  width={244}
                  height={340}
                  loading="lazy"
                  className="aspect-[488/680] h-auto w-full rounded-[4.75%/3.5%] bg-sunken"
                />
              ) : (
                <span className="block aspect-[488/680] rounded-[4px] bg-sunken p-1 text-[12px]">{k.card.name}</span>
              )}
            </CardLink>
            <p className="mt-1.5 text-[13px] leading-[1.35]">
              <b className="block truncate font-semibold text-ink" title={k.card.name}>
                {k.card.name}
              </b>
              <span className="num text-muted">
                {pct(k.pct, 0)}
                <span className="max-sm:hidden"> of lists</span> · {k.avg.toFixed(1)}×
              </span>
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[12.5px] leading-[1.45] text-muted">
        Share of lists playing each card main deck, and copies when played.{" "}
        {artists.length ? `Card art by ${artists.join(", ")}; images from Scryfall, ©Wizards of the Coast.` : "Card images from Scryfall, ©Wizards of the Coast."}
      </p>
    </section>
  );
}

/**
 * The page when no deck of the archetype matches the range and filters (an X-point filter on an
 * archetype that never played one, a range before it existed): say so, and link to the views that
 * do have its decks instead of showing an empty ledger.
 */
export function ArchetypeEmpty({ data }: { data: ArchetypeData }) {
  const { arch, f } = data;
  const first = data.allMonths[0];
  const last = data.allMonths[data.allMonths.length - 1];
  const latest = data.decks[0]; // newest first; the non-date filters apply, all months
  const filtered = !!(f.minPlayers || f.platform !== "all" || f.top8 || f.country || f.rules);
  const plain = { ...f, minPlayers: 0, platform: "all" as const, top8: false, country: null, rules: null };
  const links = [
    ...(latest ? [{ href: archetypePath(arch.slug, filtersQuery({ ...f, from: first, to: last })), label: "These filters, all dates" }] : []),
    ...(filtered ? [{ href: archetypePath(arch.slug, filtersQuery(plain)), label: "This range, no other filters" }] : []),
    ...(filtered && !latest ? [{ href: archetypePath(arch.slug, filtersQuery({ ...plain, from: first, to: last })), label: "All its decks" }] : []),
  ];
  return (
    <div>
      <FilterBar path={archetypePath(arch.slug)} filters={f} months={data.allMonths} />
      {/* Back to the list with the same filters. */}
      <Breadcrumb items={[{ label: "Archetypes", href: `/archetypes?${filtersQuery(f)}` }, { label: arch.name }]} className="mb-2 md:mb-3" />
      <p className="kicker">{formatLabel(data.format)}</p>
      <h1 className="mt-1.5 text-[36px] leading-[1.05] tracking-[-0.02em] md:text-[48px]">{arch.name}</h1>
      <section aria-label="No decks" className="panel mt-6 max-w-2xl pt-3">
        <p className="text-[17px] text-ink">No {arch.name} decks match these filters.</p>
        <p className="mt-1.5 text-[14.5px] text-ink-2">
          Shown: {describeFilters(f)}.{" "}
          {latest
            ? `Its latest deck with these filters is from ${dateLabel(latest.date)}.`
            : filtered
              ? "It has no decks with these filters at any date."
              : ""}
        </p>
        {links.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2.5">
            {links.map((l) => (
              <li key={l.href}>
                <Link prefetch={false} className="btn" href={l.href}>
                  {l.label} <Arrow />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
