"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { CURRENCIES, type Currency } from "@/lib/currency";

/**
 * Prices: Cardmarket · EUR | TCGplayer · USD, and in a format that offers it (Old School) whether
 * Collectors' and International Edition count. A GET form to the current page that keeps its other
 * query parameters, so `?cur=` / `?ce=` set their cookies (proxy.ts) and the page reloads with them.
 * A full page load, like FormatSwitch: the header and footer belong to the root layout and depend
 * on the cookies. Changing a select submits; without JS the Go button does. The currency select
 * shows only with more than one currency to choose from (lib/formats.ts currenciesOf).
 */
/** `compact`: the phone row's version, options as "EUR" / "USD" so the row keeps to one line (the footer names the marketplaces). */
export default function CurrencySwitch({ currency, currencies, ce, compact = false }: { currency: Currency; currencies: Currency[]; ce: boolean | null; compact?: boolean }) {
  const pathname = usePathname() ?? "/";
  const params = useSearchParams();
  const hidden = [...(params ?? [])].filter(([k]) => k !== "cur" && k !== "ce");
  const submit = (e: React.ChangeEvent<HTMLSelectElement>) => e.currentTarget.form?.submit();
  return (
    <form method="get" action={pathname} className="flex min-w-0 flex-wrap items-center gap-1.5 xl:flex-nowrap">
      {hidden.map(([k, v], i) => (
        <input key={i} type="hidden" name={k} value={v} />
      ))}
      {/* No visible "Prices" label: the header row stays max-w-6xl at every width and is full; the selects are named
          (aria-label) and the footer names the marketplaces. */}
      {currencies.length > 1 ? (
        <select name="cur" aria-label="Prices" defaultValue={currency} onChange={submit} className="select min-h-10 md:min-h-9">
          {CURRENCIES.filter((c) => currencies.includes(c.key)).map((c) => (
            <option key={c.key} value={c.key}>
              {compact ? c.short : c.label}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input type="hidden" name="cur" value={currency} />
          <span
            className="inline-flex min-h-10 items-center rounded-[4px] border border-line bg-sunken px-2 font-mono text-[12px] whitespace-nowrap text-muted md:min-h-9"
            title="Without CE/IE, prices are shown in EUR only (TCGplayer has no market price for original Power)"
          >
            {currency.toUpperCase()} only
          </span>
        </>
      )}
      {ce !== null && (
        <select
          name="ce"
          aria-label="Collectors' Edition"
          title="Collectors' and International Edition (CE/IE, square corners): many Old School events allow them"
          defaultValue={ce ? "1" : "0"}
          onChange={submit}
          className="select min-h-10 md:min-h-9"
        >
          <option value="1">{compact ? "CE/IE" : "With CE/IE"}</option>
          <option value="0">{compact ? "No CE" : "No CE/IE"}</option>
        </select>
      )}
      <noscript>
        <button type="submit" className="btn min-h-9 px-3 text-[14px]">
          Go
        </button>
      </noscript>
    </form>
  );
}
