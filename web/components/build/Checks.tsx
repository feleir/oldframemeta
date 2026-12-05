"use client";

/**
 * The builder's checks (computed by components/build/useChecks.ts on lib/builder.ts; Builder passes them with a
 * ChecksContext): the comparison base (ArchPicker.tsx), counts and legality (Old School: under the rule set picked in
 * RuleSetCheck, never Scryfall's one Old School legality), staples (the core cards left out in one line: the
 * Suggestions tab lists them with their buttons), mana against the lists, price and export. The curve and the odds
 * are the Mana tab's (ManaPanel.tsx, DeckStats.tsx). Shown in
 * the sticky rail on desktop and in the phone sheet. Wording stays descriptive: "N of M lists play this",
 * ranges of the archetype's lists, never a score or a verdict.
 */
import CopyButton from "@/components/CopyButton";
import { Approx } from "@/components/ui/Glyph";
import DeckExportActions from "@/components/deck/DeckExportActions";
import ManaSymbol from "@/components/ui/ManaSymbol";
import type { ArchData, Base, CardData, Dist, Line } from "@/lib/builder";
import { altCostCards, altCostText, colourGaps, MAIN_SIZE, SIDE_MAX, stillNeeded } from "@/lib/builder";
import { rawName } from "@/lib/cards";
import { addMonths, monthLabel } from "@/lib/filters";
import { deckText, tcgplayerMassEntry, type ListCard } from "@/lib/decklist";
import { wantsListText, type Currency } from "@/lib/currency";
import { pct, plural } from "@/lib/format";
import type { GameFormat } from "@/lib/formats";
import { COLOURS } from "@/lib/mana";
import { money } from "@/lib/prices";
import { CORE_SHARE, MIN_LISTS, UNUSUAL_SHARE } from "@/lib/thresholds";
import { useId } from "react";
import type { Arch } from "./Builder";
import CheckSection from "./CheckSection";
import ArchPicker from "./ArchPicker";
import RuleSetCheck from "./RuleSetCheck";
import type { ChecksResult } from "./useChecks";
import type { RuleSetState } from "./useRuleSet";

const range = (d: Dist | null | undefined) => (!d ? "–" : d.lo === d.hi ? `${d.lo}` : `${d.lo}–${d.hi}`);

/** The range menu's choices, in months up to the last month with data. */
const MONTHS = [1, 3, 6, 12] as const;

const Section = CheckSection;

/** What the checks are about and the actions they offer (Builder's state). */
export interface ChecksContext {
  data: ArchData | null;
  dataState: "idle" | "loading" | "error";
  base: Base;
  archetypes: Arch[];
  lastMonth: string;
  lines: Line[];
  cards: Map<string, CardData>;
  owned: Set<string>;
  currency: Currency;
  format: GameFormat;
  shareUrl: string;
  ruleset: RuleSetState | null; // Old School: the rule set picked and the list under it (useRuleSet); null in Premodern
  onArch: (slug: string) => void;
  onMonths: (n: number) => void;
  onIdeas: () => void; // the Suggestions tab
}

/** `checks`: useChecks' results for the list; `ctx`: the list, its base and the builder's actions. */
export default function Checks({ checks, ctx }: { checks: ChecksResult; ctx: ChecksContext }) {
  const { staples, mana, price, issues, counts } = checks;
  const { data, dataState, base, archetypes, lastMonth, lines, cards, owned, currency, shareUrl, ruleset, onArch, onMonths, onIdeas } = ctx;
  // Ids from useId: the checks render twice (rail and phone sheet). The generic legality line links to the Rule set heading.
  const uid = useId();
  const rulesId = `${uid}rules`;
  const total = data?.lists ?? 0;
  const thin = total < MIN_LISTS;
  const live = lines.filter((l) => l.qty > 0);
  const list: ListCard[] = live.map((l) => ({
    board: l.board,
    name: l.name,
    qty: l.qty,
    type_line: cards.get(l.key)?.type_line ?? null,
    key: l.key,
    price: cards.get(l.key)?.price ?? null,
  }));
  const text = deckText(list);
  // The range the lists were read over: the link's from/to, else what the server used (the format's default).
  const from = base.from ?? data?.from;
  const to = base.to ?? data?.to;
  const months = (() => {
    if (!from || !to || to !== lastMonth) return 0;
    for (const n of MONTHS) if (addMonths(lastMonth, -(n - 1)) === from) return n;
    return 0;
  })();
  const rangeText = !from || !to ? "Default range" : from === to ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`;
  const need = new Map(mana.needs.map((n) => [n.colour, n]));
  const sideNeed = new Map(mana.sideNeeds.map((n) => [n.colour, n]));
  const gaps = colourGaps(mana);
  // The colours the deck's spells ask for, sideboard included: a fetch land counts for both its colours, so mono-red Burn
  // has "black" and "green" sources that mean nothing. Without spells yet, the colours its lands make.
  const colours = need.size || sideNeed.size ? COLOURS.filter((c) => need.has(c) || sideNeed.has(c)) : COLOURS.filter((c) => mana.sources[c] > 0);
  const dim = thin ? "opacity-70" : "";
  const copies = counts.main + counts.side;
  // The cards not ticked "I own this", main deck and sideboard added up (the shops' lists have no sideboard).
  const needed = stillNeeded(lines, owned);
  const someOwned = checks.owned.owned > 0 && needed.length > 0;

  return (
    <div className="space-y-0 text-[14px]">
      <h2 className="sr-only">Checks</h2>
      <Section title="Compared with">
        <div className="flex flex-wrap gap-2">
          <ArchPicker id={`${uid}arch`} archetypes={archetypes} current={base.arch} onPick={onArch} />
          <label className="sr-only" htmlFor={`${uid}months`}>
            Months of lists
          </label>
          <select id={`${uid}months`} className="select min-h-11" value={months} onChange={(e) => onMonths(Number(e.target.value))}>
            {months === 0 && <option value={0}>{rangeText}</option>}
            {MONTHS.map((n) => (
              <option key={n} value={n}>
                {n === 1 ? `Last month (${monthLabel(lastMonth)})` : `Last ${n} months`}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-1.5 text-ink-2" aria-live="polite">
          {!base.arch
            ? "Pick an archetype to compare the list with its tournament lists."
            : dataState === "loading" && !data
              ? "Reading the lists…"
              : dataState === "error"
                ? "The lists could not be read just now; the checks below that need them are missing."
                : data
                  ? `${total} ${data.name} ${total === 1 ? "list" : "lists"} · ${data.label}`
                  : ""}
        </p>
        {data && thin && <p className="mt-1 text-[13px] text-muted">Fewer than {MIN_LISTS} lists: the comparisons below are greyed, a hint at most.</p>}
      </Section>

      <Section title="Counts and legality">
        <p className="num">
          Main deck <b>{counts.main}</b> <span className="text-muted">/ {MAIN_SIZE}</span> · Sideboard <b>{counts.side}</b>{" "}
          <span className="text-muted">/ up to {SIDE_MAX}</span>
        </p>
        {[...counts.warnings, ...issues.map((i) => `${i.name}: ${i.text}.`)].map((w) => (
          <p key={w} className="mt-1 text-[var(--down)]">
            {w}
          </p>
        ))}
        {/* Old School has no single legality: the line defers to the rule set picked below (useRuleSet), so the two never disagree. */}
        {ruleset ? (
          <p className={`mt-1 ${ruleset.issues.length ? "text-[var(--down)]" : "text-muted"}`} aria-live="polite">
            {ruleset.loading && !ruleset.issues.length ? (
              "Checking the printings…"
            ) : ruleset.issues.length ? (
              <a className="link" href={`#${rulesId}`}>
                {plural(ruleset.issues.length, "problem")} under {ruleset.rs.label}
              </a>
            ) : (
              `Legal under ${ruleset.rs.label}.`
            )}
          </p>
        ) : (
          !counts.warnings.length && !issues.length && <p className="mt-1 text-muted">Every card is legal in the format as listed.</p>
        )}
      </Section>

      {ruleset && <RuleSetCheck ruleset={ruleset} headingId={rulesId} />}

      {data && staples && (
        <Section title="Staples">
          <div className={dim}>
            {staples.missing.length === 0 ? (
              <p className="text-muted">Every card in {pct(CORE_SHARE, 0)}+ of the lists is in this main deck.</p>
            ) : (
              <p className="text-ink-2">
                {staples.missing.length === 1 ? "One card" : `${staples.missing.length} cards`} in {pct(CORE_SHARE, 0)}+ of the lists{" "}
                {staples.missing.length === 1 ? "is" : "are"} not in this main deck: {staples.missing.map((m) => m.name).join(", ")}.{" "}
                <button type="button" className="link" onClick={onIdeas}>
                  Suggestions
                </button>
              </p>
            )}
            {staples.unusual.size > 0 && (
              <p className="mt-2">
                <span className="text-ink-2">Unusual picks (in under {pct(UNUSUAL_SHARE, 0)} of the lists): </span>
                {[...staples.unusual]
                  .map((k) => {
                    const r = data.main.find((x) => x.key === k);
                    return `${cards.get(k)?.name ?? rawName(k)} (${r?.lists ?? 0} of ${total})`;
                  })
                  .join(", ")}
              </p>
            )}
            {staples.counts.size > 0 && (
              <p className="mt-2">
                <span className="text-ink-2">Copies that differ from most lists: </span>
                {[...staples.counts]
                  .map(([k, usual]) => `${cards.get(k)?.name ?? k} ${live.find((l) => l.key === k && l.board === "main")?.qty ?? 0} here, most play ${usual}`)
                  .join("; ")}
              </p>
            )}
          </div>
        </Section>
      )}

      <Section title="Mana">
        <p className="num">
          Lands <b>{mana.lands}</b>
          {data?.lands && (
            <span className="text-muted">
              {" "}
              (lists: {range(data.lands)}, middle {data.lands.median})
            </span>
          )}
        </p>
        <ul className="mt-1 space-y-0.5">
          {colours.map((c) => {
            const n = need.get(c);
            return (
              <li key={c} className="num flex items-start gap-x-1.5">
                <span className="mt-[3px]">
                  <ManaSymbol color={c} size={14} />
                </span>
                <span>
                  {c} sources <b>{mana.sources[c]}</b>
                  {data && <span className={`text-muted ${dim}`}> (lists: {range(data.sources[c])})</span>}
                  <span className="text-muted">
                    {" "}
                    ·{" "}
                    {n
                      ? `${n.cards} ${n.cards === 1 ? "card asks" : "cards ask"} for ${c}${n.most > 1 ? `, up to ${c.repeat(n.most)}` : ""}`
                      : `no main-deck spell asks for ${c}`}
                    {sideNeed.has(c) && `; ${sideNeed.get(c)!.cards} in the sideboard`}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        {gaps.map((g) => (
          <p key={g.colour} className="num mt-1 text-[var(--down)]">
            No {g.colour} sources: {[g.main ? `${g.main} main-deck` : "", g.side ? `${g.side} sideboard` : ""].filter(Boolean).join(" and ")}{" "}
            {g.main + g.side === 1 ? "card asks" : "cards ask"} for {g.colour}.
          </p>
        ))}
        {mana.unknown.length > 0 && <p className="mt-1 text-[13px] text-muted">Not counted (colours unknown here): {mana.unknown.join(", ")}.</p>}
        <p className="num mt-1.5">
          Non-basic lands <b>{mana.nonbasic}</b>
          {data?.nonbasic && <span className={`text-muted ${dim}`}> (lists: {range(data.nonbasic)})</span>}
        </p>
        {data && data.hate.lists > 0 && data.hate.cards.length > 0 && (
          <p className="mt-0.5 text-[13px] text-muted">
            Of the other archetypes&apos; {data.hate.lists.toLocaleString("en")} lists in the range:{" "}
            {data.hate.cards
              .slice(0, 5)
              .map((h) => `${h.name} in ${pct(h.lists / data.hate.lists, 0)}`)
              .join(", ")}{" "}
            (main deck or sideboard).
          </p>
        )}
        <p className="mt-1.5 text-[12.5px] text-muted">
          Sources: lands by their basic land types, other lands and mana creatures or artifacts from a hand-kept table; a fetch land counts for both its
          colours. Lists: most of the archetype&apos;s lists (10th to 90th percentile).
        </p>
      </Section>

      <Section title="Price">
        <p className="num">
          The {copies}:{" "}
          <b>
            {price.unpriced ? <Approx /> : null}
            {money(price.total, currency)}
          </b>
          {data?.medianPrice !== null && data?.medianPrice !== undefined && (
            <span className="text-muted"> · the middle list: {money(data.medianPrice, currency)}</span>
          )}
        </p>
        <p className="num mt-0.5">
          Still to buy:{" "}
          <b>
            {price.unpriced ? <Approx /> : null}
            {money(price.toBuy, currency)}
          </b>{" "}
          <span className="text-muted">
            ({checks.owned.owned} of {checks.owned.cards} {checks.owned.cards === 1 ? "card" : "cards"} ticked &ldquo;I own this&rdquo;)
          </span>
        </p>
        {price.unpriced > 0 && <p className="mt-0.5 text-[13px] text-muted">{price.unpriced} without a price, counted as 0.</p>}
      </Section>

      <Section title="Export">
        <div className="flex flex-wrap items-start gap-2">
          <CopyButton text={shareUrl} label="Copy link" />
          <DeckExportActions
            text={text}
            name={data?.name ?? "deck"}
            size="xs"
            buy={!live.length ? null : currency === "usd" ? { tcgplayer: tcgplayerMassEntry(list) } : { wants: wantsListText(list) }}
            needed={
              !someOwned ? null : currency === "usd" ? { tcgplayer: tcgplayerMassEntry(needed) } : { wants: wantsListText(needed) }
            }
          />
        </div>
        <p className="mt-1.5 text-[12.5px] text-muted">
          The link holds the whole list. Copy list and Download .txt give the MTGO text (main deck, then the sideboard) that most deck tools read.{" "}
          {live.length > 0 && (
            <>
              Buy {currency === "usd" ? "on TCGplayer" : "on Cardmarket (copies the Wants text, then opens your Wants lists)"}: main + sideboard, added up
              per card
              {someOwned ? `; what's still needed leaves out the ${checks.owned.owned} ${checks.owned.owned === 1 ? "card" : "cards"} ticked.` : "."}
            </>
          )}
        </p>
      </Section>
    </div>
  );
}


/** Under a curve: the alternative-cost cards it counts at their full mana value (lib/builder.ts ALT_COST). */
export function AltCostNote({ lines, cards }: { lines: Line[]; cards: Map<string, CardData> }) {
  const alt = altCostCards(lines, cards);
  if (!alt.length) return null;
  return (
    <p className="mt-1.5 text-[13px] leading-snug text-muted">
      Counted at full mana value, though usually cast for an alternative cost: {altCostText(alt)}.
    </p>
  );
}
