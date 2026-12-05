"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GameFormat } from "@/lib/formats";
import CarryLink from "./CarryLink";
import { GUIDE, isCurrent, NAV_SECTIONS, type NavItem } from "./nav";

/** One section with its hint: the same row in a header panel and in the phone menu. */
function SectionLink({ item, format, here }: { item: NavItem; format: GameFormat; here: boolean }) {
  return (
    <CarryLink
      href={item.href}
      format={format}
      carry={item.carry !== false}
      aria-current={here ? "page" : undefined}
      className="flex min-h-12 items-baseline justify-between gap-3 border-b border-line py-3 text-ink hover:bg-sunken"
    >
      <span className={`shrink-0 font-serif text-[19px] leading-tight font-semibold ${here ? "underline decoration-accent decoration-2 underline-offset-[5px]" : ""}`}>
        {item.label}
      </span>
      <span className="text-right text-[13px] text-muted">{item.hint}</span>
    </CarryLink>
  );
}

/** Close an open panel on Esc (focus back on its button), a click outside or navigating. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>, button: React.RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    const onClick = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open, close, ref, button]);
}

/**
 * Wide screens: the five sections (components/site/nav.ts NAV_SECTIONS) as plain links in the header. Start here is
 * not among them: the header row (max-w-6xl) has no room for it beside Old School's CE/IE select; the phone menu
 * lists it first, and the home page and the footer link it.
 * The section holding the current page is ink 600 with a 2 px accent marker on the header's bottom edge: one of the
 * two places the accent appears (the logo is the other). A section's other pages are tabs on the page itself
 * (components/site/SectionTabs.tsx), so the header opens no panels.
 */
export function NavLinks({ format }: { format: GameFormat }) {
  const pathname = usePathname() ?? "/";
  return (
    <nav aria-label="Main" className="relative hidden h-full items-stretch xl:flex">
      {NAV_SECTIONS[format].map((s) => {
        const current = isCurrent(s, pathname);
        return (
          <CarryLink
            key={s.label}
            href={s.href}
            format={format}
            carry={s.carry !== false}
            aria-current={current ? "page" : undefined}
            title={s.hint}
            className={`relative flex items-center whitespace-nowrap px-2.5 text-[15px] transition-colors ${current ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
          >
            {s.label}
            <span aria-hidden="true" className={`absolute inset-x-2.5 -bottom-px h-[2px] ${current ? "bg-accent" : "bg-transparent"}`} />
          </CarryLink>
        );
      })}
    </nav>
  );
}

/**
 * Phones and tablets (under 1280 px): a "Menu" button that opens Start here and the same five sections as the header
 * (NAV_SECTIONS), each with its one-line hint.
 */
export function MobileMenu({ format }: { format: GameFormat }) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const prevPath = useRef(pathname);
  // Close after navigating (state adjusted during render, no effect needed).
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref, button);

  useEffect(() => {
    const pathChanged = prevPath.current !== pathname;
    prevPath.current = pathname;
    if (open) {
      wasOpen.current = true;
      const frame = requestAnimationFrame(() => {
        menuRef.current?.querySelector<HTMLElement>("a, button")?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      if (!pathChanged && (!document.activeElement || document.activeElement === document.body || menuRef.current?.contains(document.activeElement))) {
        button.current?.focus();
      }
    }
  }, [open, pathname]);

  return (
    <div ref={ref} className="xl:hidden">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 shrink-0 items-center gap-1.5 rounded-[4px] border border-control bg-surface px-2.5 text-[15px] text-ink hover:bg-sunken min-[400px]:gap-2 min-[400px]:px-3"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          {open ? (
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          ) : (
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          )}
        </svg>
        {/* Under 400 px the word goes (still read out): the header row keeps the search button beside it. */}
        <span className="max-[399px]:sr-only">Menu</span>
      </button>
      <nav
        ref={menuRef}
        id="mobile-menu"
        aria-label="Main"
        hidden={!open}
        // Scrolls inside itself: it hangs from the sticky header, so a menu taller than a short screen (a phone held
        // sideways) could not be scrolled into view with the page, and its last sections were out of reach.
        className="absolute inset-x-0 top-full max-h-[calc(100dvh-var(--header-h))] overflow-y-auto overscroll-contain border-b-2 border-rule bg-surface shadow-lg"
      >
        <ul className="mx-auto max-w-6xl px-4 pt-1 pb-3">
          {/* Start here first: on a phone it is where a newcomer looks. */}
          <li>
            <SectionLink item={GUIDE} format={format} here={isCurrent(GUIDE, pathname)} />
          </li>
          {NAV_SECTIONS[format].map((s) => (
            <li key={s.label}>
              <SectionLink item={s} format={format} here={isCurrent(s, pathname)} />
            </li>
          ))}
          <li>
            <Link
              href="/about"
              prefetch={false}
              aria-current={pathname === "/about" ? "page" : undefined}
              className="flex min-h-12 items-baseline justify-between gap-3 py-3 text-ink hover:bg-sunken"
            >
              <span
                className={`font-serif text-[19px] leading-tight font-semibold ${pathname === "/about" ? "underline decoration-accent decoration-2 underline-offset-[5px]" : ""}`}
              >
                About
              </span>
              <span className="text-right text-[13px] text-muted">What this site is, suggestions</span>
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  );
}
