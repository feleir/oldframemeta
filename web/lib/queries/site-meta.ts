// site_meta (scraper/metasql.py site_meta_sql): one row per schema with the facts every page header and footer shows,
// read once per data version and served from memory (lib/db.ts perDataVersion; the version check runs at most once a
// minute): the data range (dataMonths, latestEventDate), the newest event per source (newestEvents: the footer and
// the health check), the price files' dates (cardPriceDate), the countries (the filter bar's regions) and the lists shared
// by field decks (shared_lists: whether month summaries' list counts add up).
import { allIn, perDataVersion } from "../db";
import type { GameFormat } from "../formats";
import { currentFormat } from "../mode";

export interface SiteMeta {
  first_month: string | null; // YYYY-MM, of events with a date
  last_month: string | null;
  latest_date: string | null; // the newest event's date
  newest: { source: string; date: string }[]; // per source, its newest ISO event date, by source
  price_date_eur: string | null; // card_prices.date (the Cardmarket guide)
  price_date_usd: string | null; // card_prices.usd_date (Scryfall)
  countries: { country: string; events: number }[]; // events per country (twins folded), most first
  // Card lists that stand for more than one field deck (two tcdecks decks linked to one MTGTop8 list). While none does,
  // the summaries that count lists per month add up exactly (agg_hosers, agg_card_month for rareTopCards).
  shared_lists: number;
  // The digest of the hoser list agg_hosers was built from (scraper/metasql.py hosers_digest, lib/hoser-digest.ts): the
  // site reads agg_hosers only while its own list's is the same (a hosers.json change reaches the site first).
  hosers_digest: string;
  // Old School: the first day of the current X-point list (scraper/oldschool.py POINTS_SINCE, written by metasql
  // site_meta_sql); null in Premodern. lib/oldschool.ts pointsSince reads it.
  points_since: string | null;
}

interface SiteMetaRow {
  first_month: string | null;
  last_month: string | null;
  latest_date: string | null;
  newest: string | null;
  price_date_eur: string | null;
  price_date_usd: string | null;
  countries: string | null;
  shared_lists: number;
  hosers_digest: string;
  points_since: string | null;
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** The format's site_meta row (the request's format by default). */
export async function siteMeta(fmt?: GameFormat): Promise<SiteMeta> {
  const f = fmt ?? (await currentFormat());
  return perDataVersion(`site_meta ${f}`, async () => {
    const [row] = await allIn<SiteMetaRow>(
      f,
      `SELECT first_month, last_month, latest_date, newest, price_date_eur, price_date_usd,
              countries, shared_lists, hosers_digest, points_since
       FROM site_meta LIMIT 1`,
    );
    if (!row) throw new Error(`site_meta of ${f} is empty`);
    return {
      first_month: row.first_month,
      last_month: row.last_month,
      latest_date: row.latest_date,
      newest: parseJsonArray<{ source: string; date: string }>(row.newest),
      price_date_eur: row.price_date_eur,
      price_date_usd: row.price_date_usd,
      countries: parseJsonArray<{ country: string; events: number }>(row.countries),
      shared_lists: Number(row.shared_lists),
      hosers_digest: row.hosers_digest,
      points_since: row.points_since,
    };
  });
}
