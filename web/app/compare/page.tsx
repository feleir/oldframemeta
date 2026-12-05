// /compare?d=123&d=456: two to four card lists side by side (deck ids, as the checkboxes of an
// archetype's Results and of the deck search send them). One row per card, main deck and sideboard
// apart, one column per list with its copies; rows where the lists differ are shaded and marked ≠;
// `diff=1` shows only those. Each list's copies and price (cheapest printings) at the foot. Built
// from the deck pages' own queries (lib/queries.ts deckPage, deckCards) and lib/compare.ts.
// Not indexed: any pair of decks is a URL, and robots.txt keeps crawlers off query strings anyway.
import type { Metadata } from "next";
import Link from "next/link";
import CardLink from "@/components/CardLink";
import { Approx } from "@/components/ui/Glyph";
import Segmented from "@/components/ui/Segmented";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import { compareLists, MAX_COMPARE, parseCompareIds, type CompareRow } from "@/lib/compare";
import { marketplace } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { placeOf } from "@/lib/finishes";
import { formatLabel, printingNote } from "@/lib/formats";
import { currentCE, currentCurrency, currentFormat, type GameFormat } from "@/lib/mode";
import { money } from "@/lib/prices";
import { archetypes, deckCards, deckPage } from "@/lib/queries";
import { archetypePath, deckPath, formatQuery, inFormat } from "@/lib/routes";
import type { SearchParams } from "@/lib/filters";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `Compare ${game} lists`,
    description: `Two to four ${game} card lists side by side: copies of every card, main deck and sideboard, and what each list costs.`,
    robots: { index: false, follow: false },
  };
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const ids = parseCompareIds(sp.d);
  const onlyDiff = sp.diff === "1";
  const [format, currency, ce] = await Promise.all([currentFormat(), currentCurrency(), currentCE()]);
  const [decks, archs] = await Promise.all([Promise.all(ids.map((id) => deckPage(id))), archetypes()]);
  // Decks that exist here and have a card list; the others are named, not compared.
  const found = decks.flatMap((d) => (d && d.lid !== null ? [d] : []));
  const skipped = ids.filter((id, i) => !decks[i] || decks[i]!.lid === null);
  const cardLists = await Promise.all(found.map((d) => deckCards(d.lid!, currency)));
  const t = compareLists(cardLists.map((cards) => ({ cards })));
  const slugOf = new Map(archs.map((a) => [a.id, a.slug]));

  const keep = new URLSearchParams();
  for (const d of found) keep.append("d", String(d.id));
  if (format === "oldschool") keep.set("format", "oldschool");
  if (currency === "usd") keep.set("cur", "usd");
  const self = (diff: boolean, drop?: number) => {
    const p = new URLSearchParams([...keep].filter(([k, v]) => !(k === "d" && Number(v) === drop)));
    if (diff) p.set("diff", "1");
    return `/compare?${p}`;
  };
  const fmtQuery = formatQuery(format);

  return (
    <div>
      <PageHeader kicker={<>Compare lists · {formatLabel(format)}</>} title="Lists side by side" />
      {found.length < 2 ? (
        <div className="mt-3 max-w-[70ch] text-[15px] text-ink-2">
          <p>
            {found.length === 1 ? "Only one of these decks has a card list here." : "Pick the lists to compare first."} Tick 2 to {MAX_COMPARE} lists in an
            archetype&apos;s Results or in the{" "}
            <Link prefetch={false} href={inFormat("/decks", format)} className="link">
              deck search
            </Link>
            , then press Compare.
          </p>
          {found.length === 1 && (
            <p className="mt-2">
              <Link prefetch={false} href={deckPath(found[0].id, format)} className="link">
                Open {found[0].player || "that"}&apos;s list
              </Link>
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="mt-2 max-w-[70ch] text-[15px] text-ink-2">
            Every card of the {found.length} lists, the cards they all play first.{" "}
            {t.differing === 0 ? (
              "The lists are the same."
            ) : (
              <>
                {t.differing} rows differ (shaded, marked <DiffMark className="text-ink" />).
              </>
            )}
          </p>
          {skipped.length > 0 && <p className="mt-1 text-[14px] text-muted">Left out (no card list here): deck {skipped.join(", ")}.</p>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Segmented
              label="Rows"
              options={[
                { label: "Every card", href: self(false), active: !onlyDiff },
                { label: "Only differences", href: self(true), active: onlyDiff },
              ]}
            />
          </div>
          <TableScroll label="Copies per card in each list, scrolls sideways" className="mt-4 rounded-[4px] border border-line md:w-fit">
            <table className="w-full border-collapse text-[14px] md:w-auto md:min-w-[40rem]">
              <caption className="sr-only">Copies per card in each list; rows where the lists differ are marked “differs”.</caption>
              <thead>
                <tr className="align-bottom">
                  <th scope="col" className="sticky left-0 z-10 min-w-[6.5rem] border-b border-line bg-surface px-2 py-2 text-left font-normal sm:min-w-[8rem] sm:px-2.5">
                    <span className="micro">Card</span>
                  </th>
                  {found.map((d) => {
                    const slug = d.archetype_id !== null ? slugOf.get(d.archetype_id) : undefined;
                    return (
                      <th key={d.id} scope="col" className="min-w-[6.5rem] border-b border-l border-line bg-surface px-2 py-2 text-left align-top font-normal sm:min-w-[7.5rem] sm:px-2.5">
                        <Link prefetch={false} href={deckPath(d.id, format)} className="link block font-semibold">
                          {d.player || "Unknown player"}
                        </Link>
                        {slug ? (
                          <Link prefetch={false} href={archetypePath(slug, fmtQuery)} className="block text-[13px] text-ink-2 hover:underline">
                            {d.archetype}
                          </Link>
                        ) : (
                          <span className="block text-[13px] text-muted">{d.archetype ?? "Unclassified"}</span>
                        )}
                        <span className="block text-[12.5px] text-muted">
                          {placeOf(d.rank_text, d.players, d.event)} · {d.date ? dateLabel(d.date) : ""}
                        </span>
                        {found.length > 2 && (
                          <Link prefetch={false} href={self(onlyDiff, d.id)} className="link inline-flex min-h-8 items-center text-[12.5px]" aria-label={`Remove ${d.player || "this"} list from the comparison`}>
                            Remove
                          </Link>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <Board title="Main deck" rows={t.main} onlyDiff={onlyDiff} cols={found.length} format={format} />
              <Board title="Sideboard" rows={t.side} onlyDiff={onlyDiff} cols={found.length} format={format} />
              <tfoot>
                <FootRow label="Main deck" values={t.totals.map((x) => String(x.main))} />
                <FootRow label="Sideboard" values={t.totals.map((x) => String(x.side))} />
                <FootRow label="Price" values={t.totals.map((x) => `${x.missing ? "about " : ""}${money(x.price, currency)}`)} strong />
              </tfoot>
            </table>
          </TableScroll>
          <p className="mt-3 text-[13px] text-muted">
            Price: each list at every card&apos;s cheapest {marketplace(currency)} {printingNote(format, ce)}; <Approx /> &ldquo;about&rdquo; when a card has no price. Copies
            are as the lists were reported; a card both lists play in the same numbers is not shaded.
          </p>
        </>
      )}
    </div>
  );
}

function Board({ title, rows, onlyDiff, cols, format }: { title: string; rows: CompareRow[]; onlyDiff: boolean; cols: number; format: GameFormat }) {
  const shown = onlyDiff ? rows.filter((r) => r.differs) : rows;
  if (!rows.length) return null;
  return (
    <tbody>
      <tr>
        <th scope="colgroup" colSpan={cols + 1} className="border-b border-line bg-sunken px-2.5 py-1.5 text-left">
          <span className="sticky left-2.5 micro">
            {title} · {shown.length} {shown.length === 1 ? "card" : "cards"}
            {onlyDiff && shown.length < rows.length ? ` of ${rows.length}` : ""}
          </span>
        </th>
      </tr>
      {shown.map((r) => {
        const most = Math.max(...r.qty);
        return (
          <tr key={`${r.board}:${r.key}`} className={r.differs ? "bg-[color-mix(in_srgb,var(--band)_16%,var(--surface))]" : "bg-surface"}>
            <th scope="row" className="sticky left-0 z-10 max-w-[8.5rem] border-b border-line bg-inherit px-2 py-1 text-left font-normal sm:max-w-[10rem] sm:px-2.5 md:max-w-[14rem]">
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className={`inline-flex w-3 shrink-0 items-center justify-center ${r.differs ? "text-ink" : "invisible"}`}>
                  <DiffMark />
                </span>
                <span className="min-w-0 truncate">
                  {r.oracle_id ? (
                    <CardLink name={r.name} format={format} image={r.image} />
                  ) : (
                    <span className="text-ink">{r.name}</span>
                  )}
                </span>
                {r.differs && <span className="sr-only">(differs)</span>}
              </span>
            </th>
            {r.qty.map((q, i) => (
              <td key={i} className={`num border-b border-l border-line px-2.5 py-1 text-right ${q === 0 ? "text-muted" : r.differs && q === most ? "font-semibold" : ""}`}>
                {q === 0 ? <span aria-label="none">–</span> : q}
              </td>
            ))}
          </tr>
        );
      })}
    </tbody>
  );
}

function FootRow({ label, values, strong }: { label: string; values: string[]; strong?: boolean }) {
  return (
    <tr className="bg-surface">
      <th scope="row" className="sticky left-0 z-10 border-t border-line bg-surface px-2.5 py-1.5 text-left font-normal">
        <span className="micro">{label}</span>
      </th>
      {values.map((v, i) => (
        <td key={i} className={`num border-t border-l border-line px-2.5 py-1.5 text-right ${strong ? "font-semibold" : ""}`}>
          {v}
        </td>
      ))}
    </tr>
  );
}

/** Drawn "not equal" mark so differing rows never fall back to a system font. */
function DiffMark({ className = "" }: { className?: string }) {
  return (
    <svg
      width="0.85em"
      height="0.85em"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      className={`inline-block shrink-0 ${className}`}
      style={{ verticalAlign: "-0.1em" }}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
    >
      <path d="M3 6h10M3 10h10M11 2.5L5 13.5" />
    </svg>
  );
}
