import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import CarryLink from "@/components/site/CarryLink";
import CurrencySwitch from "@/components/site/CurrencySwitch";
import FiltersRemoved from "@/components/site/FiltersRemoved";
import FormatInUrl from "@/components/site/FormatInUrl";
import FormatOffer from "@/components/site/FormatOffer";
import SectionTabs from "@/components/site/SectionTabs";
import FormatSwitch from "@/components/site/FormatSwitch";
import NavProgress from "@/components/site/NavProgress";
import Logo from "@/components/site/Logo";
import { MobileMenu, NavLinks } from "@/components/site/NavLinks";
import SiteFooter from "@/components/site/SiteFooter";
import ServiceWorker from "@/components/site/ServiceWorker";
import SessionBeacon from "@/components/site/SessionBeacon";
import SiteSearch from "@/components/site/SiteSearch";
import ThemeToggle, { THEME_SCRIPT } from "@/components/site/ThemeToggle";
import { ManaSprite } from "@/components/ui/ManaSymbol";
import { availableFormats } from "@/lib/db";
import { currenciesOf, profile } from "@/lib/formats";
import { currentCE, currentCurrency, currentFormat } from "@/lib/mode";
import { shareImageMeta, SITE_URL } from "@/lib/site";
import { alt as OG_ALT } from "./opengraph-image";
import { fontClasses } from "./fonts";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  return {
    // Absolute URLs for the share image; SITE_URL overrides it for other hosts.
    metadataBase: new URL(SITE_URL),
    title: { default: "Old Frame Meta", template: "%s · Old Frame Meta" },
    description: "What is winning in Premodern and Old School Magic: archetype shares, how lists change, rogue decks that place, X-point points and what decks cost.",
    // The share image (app/opengraph-image.tsx) is drawn for the current format; its URL says which.
    ...shareImageMeta("/opengraph-image", await currentFormat(), OG_ALT, await currentCurrency()),
  };
}

export const viewport: Viewport = {
  themeColor: [
    // --bg of each theme (app/globals.css): the browser chrome matches the paper.
    { media: "(prefers-color-scheme: light)", color: "#f5f1e8" },
    { media: "(prefers-color-scheme: dark)", color: "#12110f" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const format = await currentFormat();
  const formats = await availableFormats(); // one schema only: no format switch
  const currency = await currentCurrency();
  // The Prices switch (EUR or USD, and Collectors' Edition where the format offers it) needs the page's query
  // string (useSearchParams), hence the Suspense; shown when there is something to choose (lib/formats.ts).
  const ce = await currentCE();
  const currencies = currenciesOf(format, ce);
  const ceChoice = profile(format).collectorsEdition ? ce : null;
  const currencySwitch = (compact: boolean) =>
    currencies.length < 2 && ceChoice === null ? null : (
      <Suspense fallback={null}>
        <CurrencySwitch currency={currency} currencies={currencies} ce={ceChoice} compact={compact} />
      </Suspense>
    );
  const brand = "Old Frame Meta"; // the format switch says which format is shown
  return (
    <html lang="en" data-format={format} className={`h-full antialiased ${fontClasses}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col bg-bg text-ink">
        <ManaSprite />
        <FormatInUrl format={format} />
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <header className="sticky top-0 z-30 border-b border-line bg-bg">
          <div className="relative mx-auto flex h-[60px] max-w-6xl items-center gap-1.5 px-4 min-[360px]:gap-3 xl:gap-4">
            <CarryLink href="/" format={format} className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap text-ink min-[360px]:gap-2.5" aria-label={`${brand}, home`}>
              <Logo size={30} />
              {/* From 1280 px, where the sections are inline, the logo stands alone: the row (max-w-6xl at every width) also
                  holds the format and price selects. The link keeps its name (aria-label). */}
              <span className="font-serif text-[16px] leading-none font-semibold tracking-[-0.01em] min-[360px]:text-[19px] sm:text-[21px] xl:hidden">
                {brand}
              </span>
            </CarryLink>
            {/* The five sections and Start here (components/site/nav.ts NAV_SECTIONS) from 1280 px in both formats;
                under that the Menu button opens the same list. */}
            <div className="ml-2 hidden h-full xl:flex">
              <NavLinks format={format} />
            </div>
            <div className="ml-auto flex items-center gap-1.5 min-[360px]:gap-2">
              <span className="hidden lg:inline-flex">
                <FormatSwitch format={format} formats={formats} />
              </span>
              {/* Old School's header has six sections and two price selects: short price labels there ("EUR", "CE/IE"),
                  as in the phone row, so the row fits from 1280 px (the footer names the marketplaces). */}
              <span className="hidden lg:inline-flex">{currencySwitch(format === "oldschool")}</span>
              {/* Card search: in this row at every width (an icon under 520 px; the Menu button drops its word under 400 px). */}
              <SiteSearch format={format} />
              <ThemeToggle />
              <MobileMenu format={format} />
            </div>
          </div>
        </header>
        {/* Phones and tablets: the format switch and the Prices switch get a row of their own under the header. */}
        <div className="border-b border-line bg-bg lg:hidden">
          <section aria-label="Format and prices" className="flex flex-wrap items-center justify-between gap-2 px-4 py-1">
            <nav aria-label="Format">
              <FormatSwitch format={format} formats={formats} />
            </nav>
            {currencySwitch(true)}
          </section>
        </div>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none">
          <FiltersRemoved />
          {formats.length > 1 && <FormatOffer format={format} />}
          <SectionTabs format={format} />
          {children}
        </main>
        <SiteFooter format={format} currency={currency} />
        <ServiceWorker />
        <SessionBeacon />
      </body>
    </html>
  );
}
