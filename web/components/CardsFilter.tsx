/**
 * The card filter (lib/card-filter.ts) as chips: one per card, each with a visible With / Without
 * switch, the name (struck through when "without") and × to remove; a field with suggestions to add
 * another (components/CardCombobox.tsx: prefix and typo-tolerant matching, Enter takes the top match),
 * and, when they apply, All / Any (with two or more "with" cards) and Either / Main / Side (with a
 * "with" card). Used by the Archetypes index, Rogue, the deck search (/decks) and an archetype's Results.
 *
 *   <CardsFilter action="/rogue" spec={spec} cards={resolved} hidden={{ from, to }} names={played}
 *                href={(s) => `/rogue?${…}`} />
 *
 * Chips and switches are links; adding a card is a GET form (next/form: navigation inside the site
 * with JavaScript, a plain form submit without) that carries the page's other parameters (`hidden`)
 * and the current cards. A name that matches no card gets a "Did you mean" link (the closest of
 * `names`), which is how a typo is forgiven without JavaScript. Touch targets are 44px.
 */
import Form from "next/form";
import Link from "next/link";
import CardCombobox from "@/components/CardCombobox";
import Segmented from "@/components/ui/Segmented";
import { cardFilterParams, MAX_CARDS, removeTerm, replaceTerm, setTermMode, type CardFilterSpec } from "@/lib/card-filter";
import { closestName, nameIndex } from "@/lib/name-match";

export interface CardChip {
  name: string; // display name
  found: boolean; // matched a card
}

export default function CardsFilter({
  action,
  spec,
  cards,
  hidden,
  names,
  href,
  hash = "",
  example = "Opalescence",
  listId = "filter-cards",
  note,
}: {
  action: string; // the page's path
  spec: CardFilterSpec;
  cards: CardChip[]; // one per spec.terms entry, same order
  hidden: Record<string, string>; // the page's other parameters (no card/not/match/board/without/page)
  names: string[]; // suggestions (the cards played in the range, or the archetype's), most played first
  href: (spec: CardFilterSpec) => string; // the page's URL for a filter (the hash added here)
  hash?: string; // e.g. "#results"
  example?: string; // the placeholder's card
  listId?: string; // the card field's id (unique per page)
  note?: string; // what the filter applies to, under the chips
}) {
  const withN = spec.terms.filter((t) => t.mode === "with").length;
  const full = spec.terms.length >= MAX_CARDS;
  const unknown = spec.terms.flatMap((t, i) => (cards[i]?.found === false ? [{ value: t.value, i }] : []));
  const index = unknown.length ? nameIndex(names) : null;
  const go = (s: CardFilterSpec) => `${href(s)}${hash}`;
  const seg = "inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-[13px]";
  return (
    <div role="group" aria-label="Filter by cards" className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <span className="micro">Cards</span>
        {spec.terms.map((t, i) => {
          const name = cards[i]?.name ?? t.value;
          const without = t.mode === "without";
          return (
            <span
              key={`${t.mode}:${t.value}`}
              className={`inline-flex max-w-full min-w-0 items-center gap-2 rounded-[4px] border text-[14px] ${
                without ? "border-dashed border-ban bg-surface" : "border-ink bg-sunken"
              } ${cards[i]?.found === false ? "opacity-70" : ""}`}
            >
              <span role="group" aria-label={`${name}: lists with it or without it`} className="inline-flex shrink-0 self-stretch overflow-hidden rounded-l-[3px] border-r border-control">
                <Link
                  prefetch={false}
                  scroll={false}
                  href={go(setTermMode(spec, i, "with"))}
                  aria-current={!without ? "true" : undefined}
                  aria-label={`With ${name}`}
                  className={`${seg} ${!without ? "bg-ink font-semibold text-bg" : "text-ink-2 hover:bg-sunken hover:text-ink"}`}
                >
                  with
                </Link>
                <Link
                  prefetch={false}
                  scroll={false}
                  href={go(setTermMode(spec, i, "without"))}
                  aria-current={without ? "true" : undefined}
                  aria-label={`Without ${name}`}
                  className={`${seg} border-l border-control ${without ? "bg-ban font-semibold text-bg" : "text-ink-2 hover:bg-sunken hover:text-ink"}`}
                >
                  without
                </Link>
              </span>
              <span className={`min-w-0 break-words ${without ? "text-ink-2 line-through decoration-ban decoration-2" : "font-semibold text-ink"}`}>{name}</span>
              <Link
                prefetch={false}
                scroll={false}
                href={go(removeTerm(spec, i))}
                aria-label={`Remove ${name}`}
                title={`Remove ${name}`}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-line text-[18px] text-muted hover:text-ink"
              >
                ×
              </Link>
            </span>
          );
        })}
        {!full ? (
          <Form action={`${action}${hash}`} className="flex items-center gap-2">
            {Object.entries(hidden).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            {cardFilterParams(spec).map(([k, v], i) => (
              <input key={`${k}${i}`} type="hidden" name={k} value={v} />
            ))}
            <CardCombobox
              // A new field for each filter: after adding a card it starts empty again (navigation keeps client state).
              key={spec.terms.map((t) => `${t.mode}:${t.value}`).join("|")}
              name="card"
              names={names}
              id={listId}
              label={spec.terms.length ? "Add a card" : "Card name"}
              placeholder={spec.terms.length ? "Add a card…" : `e.g. ${example}`}
              className="min-h-11 w-48 max-w-[52vw] rounded-[4px] border border-control bg-surface px-2.5 text-[16px] text-ink placeholder:text-muted md:text-[14px]"
            />
            <button type="submit" className="btn btn-primary min-h-11 px-3.5 text-[14px]">
              Add
            </button>
          </Form>
        ) : (
          <span className="text-[13px] text-muted">{MAX_CARDS} cards at most</span>
        )}
        {spec.terms.length > 0 && (
          <Link prefetch={false} scroll={false} href={go({ ...spec, terms: [] })} className="link inline-flex min-h-11 items-center text-[14px]">
            Clear cards
          </Link>
        )}
      </div>
      {withN >= 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          {withN >= 2 && (
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="micro">
                Match
              </span>
              <Segmented
                label="Lists that play"
                size="sm"
                options={[
                  { label: "All of them", href: go({ ...spec, match: "all" }), active: spec.match === "all" },
                  { label: "Any of them", href: go({ ...spec, match: "any" }), active: spec.match === "any" },
                ]}
              />
            </span>
          )}
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="micro">
              Board
            </span>
            <Segmented
              label="Where the cards are played"
              size="sm"
              options={[
                { label: "Either", href: go({ ...spec, board: null }), active: spec.board === null },
                { label: "Main", href: go({ ...spec, board: "main" }), active: spec.board === "main" },
                { label: "Side", href: go({ ...spec, board: "side" }), active: spec.board === "side" },
              ]}
            />
          </span>
        </div>
      )}
      {unknown.map(({ value, i }) => {
        const near = index ? closestName(index, value) : null;
        return (
          <p key={value} className="mt-1.5 text-[14px] font-semibold text-ink">
            No card called &ldquo;{value.slice(0, 60)}&rdquo; is played here, so it matches no list.
            {near && (
              <>
                {" "}
                Did you mean{" "}
                <Link prefetch={false} scroll={false} href={go(replaceTerm(spec, i, near))} className="link">
                  {near}
                </Link>
                ?
              </>
            )}
          </p>
        );
      })}
      {note && spec.terms.length > 0 && <p className="mt-1.5 text-[13px] text-muted">{note}</p>}
    </div>
  );
}

/**
 * What to try when the card filter matches nothing: any of the cards instead of all of them, each card
 * dropped in turn, and (when the range is not all of it) the whole history.
 *
 *   <NoCardMatches spec={cf.spec} cards={cf.cards} href={(s) => …} allTime={`/rogue?…`} what="archetype" />
 */
export function NoCardMatches({
  spec,
  cards,
  href,
  allTime,
  what,
}: {
  spec: CardFilterSpec;
  cards: CardChip[];
  href: (spec: CardFilterSpec) => string;
  allTime?: string | null; // the same filter over every month with data; null when the range is that already
  what: string; // what is missing, e.g. "No archetype has a list"
}) {
  const withN = spec.terms.filter((t) => t.mode === "with").length;
  const tries: { label: string; href: string }[] = [];
  if (spec.match === "all" && withN >= 2) tries.push({ label: "Lists with any of them", href: href({ ...spec, match: "any" }) });
  if (spec.board) tries.push({ label: "Main deck or sideboard", href: href({ ...spec, board: null }) });
  if (spec.terms.length >= 2)
    spec.terms.forEach((_, i) => tries.push({ label: `Drop ${cards[i]?.name ?? spec.terms[i].value}`, href: href(removeTerm(spec, i)) }));
  if (allTime) tries.push({ label: "Every month with data", href: allTime });
  return (
    <div className="rounded-[4px] border border-line bg-sunken px-4 py-3 text-[14px]">
      <p className="font-semibold text-ink">{what} that matches these cards in this range.</p>
      {tries.length > 0 && (
        <p className="mt-1.5 text-ink-2">
          Try:{" "}
          {tries.map((t, i) => (
            <span key={t.label}>
              {i > 0 && " · "}
              <Link prefetch={false} scroll={false} href={t.href} className="link">
                {t.label}
              </Link>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
