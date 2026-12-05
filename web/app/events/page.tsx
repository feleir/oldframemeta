// /events: the format's tournaments with reported results, newest first, each one once (an MTGTop8 event
// that is the same tournament as a tcdecks one is folded into it: lib/queries/events.ts). Per tournament:
// date, name (its page), where, players, decks recorded and the winner with the winning archetype.
// Filters in the URL (lib/events.ts parseEventQuery): platform (Premodern) or rule set (Old School), event
// size, region (Premodern), month, MTGO leagues (hidden by default: 5-0 lists, not tournaments), page.
// Then "Submit results": organisers send an event the sources lack (components/EventSubmitForm.tsx,
// app/api/submit-event); nothing is stored.
import type { Metadata } from "next";
import Link from "next/link";
import EventSubmitForm from "@/components/EventSubmitForm";
import AutoSubmitForm from "@/components/ui/AutoSubmitForm";
import PageHeader from "@/components/ui/PageHeader";
import Pager from "@/components/ui/Pager";
import Section from "@/components/ui/Section";
import Segmented from "@/components/ui/Segmented";
import { dateLabel } from "@/lib/dates";
import { EVENT_SIZES, eventCountries, eventMonths, eventQueryParams, filterEvents, pageOf, parseEventQuery, whereLabel, type EventQuery } from "@/lib/events";
import { monthLabel, RULES_FILTER_OPTIONS, type SearchParams } from "@/lib/filters";
import { isLeague } from "@/lib/finishes";
import { plural } from "@/lib/format";
import { formatLabel, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { eventIndex, eventTallies } from "@/lib/queries";
import { deckPath, eventPath, inFormat, withQuery } from "@/lib/routes";
import { suggestionsEnabled } from "@/lib/suggest";
import { contactEmail } from "@/lib/contact-delivery";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} events and results`,
    description: `Recent ${game} Magic: The Gathering tournaments: players, decks recorded, the winner and the winning archetype, with each event's field and standings.`,
  };
}

const select = "select h-9 min-h-9 text-[14px]";

export default async function EventsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const fmt = await currentFormat();
  const prof = profile(fmt);
  const q = parseEventQuery(sp);
  const all = await eventIndex(fmt);
  const shown = filterEvents(all, q);
  const { rows, page, pages } = pageOf(shown, q.page);
  const tallies = await eventTallies(rows.map((e) => e.id));
  const leagues = filterEvents(all, { ...q, leagues: true }).length - shown.length;

  const base = inFormat("/events", fmt);
  const self = (change: Partial<EventQuery>, at: number | null = null) =>
    withQuery(base, { ...eventQueryParams({ ...q, ...change }), page: at && at > 1 ? String(at) : null });
  // Hidden fields for the select forms: the other filters, kept.
  const hidden = (omit: keyof EventQuery) =>
    Object.entries({ ...(fmt === "oldschool" ? { format: "oldschool" } : {}), ...eventQueryParams({ ...q, [omit]: omit === "leagues" ? false : null }) }).map(
      ([k, v]) => <input key={k} type="hidden" name={k} value={v} />,
    );
  const months = eventMonths(all);
  const countries = prof.regions ? eventCountries(all) : [];
  const filtered = Object.keys(eventQueryParams({ ...q, leagues: false })).length > 0;
  const canSubmit = suggestionsEnabled();
  const email = contactEmail();

  return (
    <div>
      <PageHeader kicker={<>Events · {formatLabel(fmt)}</>} title="Events">
        Tournaments with reported results, newest first. Each one is listed once, even when two sources report it; open one for its field
        and standings. Organising one?{" "}
        <a className="link" href="#submit-h">
          {canSubmit ? "Submit your results" : "Get your results listed"}
        </a>
        .
      </PageHeader>

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        {prof.context === "platform" ? (
          <Segmented
            label="Platform"
            options={(["all", "paper", "mtgo"] as const).map((p) => ({
              label: p === "all" ? "All" : p === "paper" ? "Paper" : "MTGO",
              href: self({ platform: p }),
              active: q.platform === p,
            }))}
          />
        ) : (
          <AutoSubmitForm action="/events" className="flex items-center gap-2">
            {hidden("rules")}
            <label className="flex items-center gap-2">
              <span className="micro">Rules</span>
              <select name="rules" defaultValue={q.rules ?? ""} className={select}>
                <option value="">All rule sets</option>
                {RULES_FILTER_OPTIONS.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <noscript>
              <button type="submit" className="btn h-9 min-h-9 px-3 text-[14px]">
                Apply
              </button>
            </noscript>
          </AutoSubmitForm>
        )}
        <Segmented
          label="Event size"
          options={[0, ...EVENT_SIZES].map((n) => ({ label: n ? `${n}+` : "Any size", href: self({ size: n }), active: q.size === n }))}
        />
        <AutoSubmitForm action="/events" className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {Object.entries({ ...(fmt === "oldschool" ? { format: "oldschool" } : {}), ...eventQueryParams({ ...q, month: null, region: null }) }).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <label className="flex items-center gap-2">
            <span className="micro">Month</span>
            <select name="month" defaultValue={q.month ?? ""} className={select}>
              <option value="">All months</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </label>
          {prof.regions && (
            <label className="flex items-center gap-2">
              <span className="micro">Region</span>
              <select name="region" defaultValue={q.region ?? ""} className={`${select} max-w-[11rem]`}>
                <option value="">Everywhere</option>
                {q.region && !countries.some((c) => c.country === q.region) && <option value={q.region}>{q.region}</option>}
                {countries.map((c) => (
                  <option key={c.country} value={c.country}>
                    {c.country}
                  </option>
                ))}
              </select>
            </label>
          )}
          <noscript>
            <button type="submit" className="btn h-9 min-h-9 px-3 text-[14px]">
              Apply
            </button>
          </noscript>
        </AutoSubmitForm>
      </div>

      <p className="meta mt-4" role="status">
        {plural(shown.length, "event")}
        {q.month ? ` in ${monthLabel(q.month)}` : ""}
        {q.leagues ? (
          <>
            {" "}
            · MTGO leagues shown (5-0 lists, no standings) ·{" "}
            <Link prefetch={false} scroll={false} className="link" href={self({ leagues: false })}>
              hide them
            </Link>
          </>
        ) : leagues > 0 ? (
          <>
            {" "}
            · {plural(leagues, "MTGO league")} left out ·{" "}
            <Link prefetch={false} scroll={false} className="link" href={self({ leagues: true })}>
              show them
            </Link>
          </>
        ) : null}
        {filtered && (
          <>
            {" "}
            ·{" "}
            <Link prefetch={false} scroll={false} className="link" href={self({ platform: "all", size: 0, region: null, month: null, rules: null })}>
              clear filters
            </Link>
          </>
        )}
      </p>

      {rows.length === 0 ? (
        <p className="mt-4 text-[15px] text-ink-2">No events match these filters.</p>
      ) : (
        <ol className="mt-2 border-t border-line">
          {rows.map((e) => {
            const t = tallies.get(e.id);
            const league = isLeague(e.name);
            return (
              <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-line py-2.5 md:grid-cols-[6.5rem_minmax(0,1fr)_auto]">
                <span className="num text-[13px] text-muted max-md:col-span-2">{dateLabel(e.date)}</span>
                <span className="min-w-0">
                  <Link prefetch={false} href={eventPath(e.id, fmt)} className="link font-semibold">
                    {e.name ?? "Unnamed event"}
                  </Link>
                  <span className="block text-[13.5px] text-ink-2">
                    {whereLabel(e)}
                    {league ? " · league, 5-0 lists" : ""}
                    {t ? ` · ${plural(t.decks, "deck")} recorded` : ""}
                    {t?.winner_archetype || t?.winner_player
                      ? !league && (
                          <>
                            {" "}
                            · won by {t.winner_player || "unknown player"},{" "}
                            {t.winner_lid !== null && t.winner_id !== null ? (
                              <Link prefetch={false} href={deckPath(t.winner_id, fmt)} className="link">
                                {t.winner_archetype ?? "Unclassified"}
                              </Link>
                            ) : (
                              (t.winner_archetype ?? "Unclassified")
                            )}
                          </>
                        )
                      : null}
                  </span>
                </span>
                <span className="num text-right text-[14px]">
                  {e.players ? (
                    <>
                      <b>{e.players}</b> <span className="text-muted">players</span>
                    </>
                  ) : (
                    <span className="text-muted" title="The source gives no player count">
                      –
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <Pager page={page} pages={pages} href={(n) => self({}, n)} prev="Newer" next="Older" />

      <Section id="submit-h" title="Submit results" className="mt-12 max-w-3xl" note="For organisers whose event is missing or wrong here.">
        <p className="mt-2 text-[15px] text-ink-2">
          Results come from {prof.sources}: an event published there (or run on TopDeck.gg) shows up here after the next weekly data
          load.
          {canSubmit ? (
            <> If yours is missing, or you have the standings and lists but no account there, send them below and we will add them by hand.</>
          ) : email ? (
            <>
              {" "}
              If yours is missing or wrong, write to{" "}
              <a className="link" href={`mailto:${email}`}>
                {email}
              </a>{" "}
              with the standings and lists and we will add them by hand.
            </>
          ) : (
            <> If yours is missing, post the results on one of them.</>
          )}
        </p>
        {canSubmit ? <EventSubmitForm /> : null}
      </Section>
    </div>
  );
}
