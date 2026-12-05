import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import CarryLink from "@/components/site/CarryLink";
import type { GameFormat } from "@/lib/formats";

/**
 * The way back above a page's title: "Archetypes / Burn / Player", the last item the current page.
 *
 *   <Breadcrumb items={[{ label: "Cards", href: "/cards" }, { label: card.name }]} />
 *   <Breadcrumb items={[{ label: "Archetypes", href, carry: format }, …, { label: deck.player }]} className="mb-4" />
 *
 * An item with `carry` links through CarryLink (it adds the filters this tab is looking at after mount); the
 * others are plain Next links without prefetch. Why: four hand-written copies of the same nav.
 */
export interface Crumb {
  label: ReactNode;
  /** Omitted on the last item (the current page). */
  href?: string;
  /** Carry the tab's filters (components/site/CarryLink.tsx) for this format. */
  carry?: GameFormat;
}

export default function Breadcrumb({ items, className = "mb-4" }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" className={`${className} text-ui text-muted`}>
      {items.map((c, i) => {
        const last = i === items.length - 1;
        const node = !c.href ? (
          <span aria-current={last ? "page" : undefined}>{c.label}</span>
        ) : c.carry ? (
          <CarryLink format={c.carry} href={c.href} className="link text-ink-2">
            {c.label}
          </CarryLink>
        ) : (
          <Link prefetch={false} href={c.href} className="link text-ink-2">
            {c.label}
          </Link>
        );
        return (
          <Fragment key={i}>
            {node}
            {last ? null : (
              <>
                {" "}
                <span aria-hidden="true">/</span>{" "}
              </>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}
