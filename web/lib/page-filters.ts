// The opening every filtered page shares: the request's format, currency and CE setting, the months
// with data, the filters parsed from the URL and the months the filter bar offers. One place owns the
// order of the defaults (lib/filters.ts parseFilters), so a page starts with one call:
//
//   const { f, first, last, allMonths, format, currency, ce } = await pageFilters(sp);
//
// Page-specific overrides stay at the call site (/regions: `{ ...f, country: null }`).
import "server-only";
import { pageFiltersOf, type PageFilters, type SearchParams } from "./filters";
import { currentCE, currentCurrency, currentFormat } from "./mode";
import { dataMonths } from "./queries";

export type { PageFilters } from "./filters";

/** The filters for a page's search params, with the request's format, currency, CE and data months. */
export async function pageFilters(sp: SearchParams): Promise<PageFilters> {
  const [format, currency, ce, months] = await Promise.all([currentFormat(), currentCurrency(), currentCE(), dataMonths()]);
  return pageFiltersOf(sp, { format, currency, ce, ...months });
}
