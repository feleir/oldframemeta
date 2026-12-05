import type { ReactNode } from "react";

/**
 * The top of a page: mono kicker, serif h1 (32 → 40 px) and an optional intro paragraph (the children). Renders
 * siblings (no wrapper), so the page's own spacing between them and what follows stays as it was.
 *
 *   <PageHeader kicker={`Cards · ${game}`} title="Cards">Every card has a page …</PageHeader>
 *   <PageHeader kicker="About" title="About Old Frame Meta" introClassName="mt-3 text-lead leading-[1.55] text-ink">…</PageHeader>
 *
 * `introClassName` replaces the intro's default classes (mt-2, 70ch, 15 px, ink-2); `titleClassName` and
 * `kickerClassName` add to the h1's and kicker's. Why: the kicker + h1 + intro trio was copied on ~15 pages.
 */
export default function PageHeader({
  kicker,
  title,
  titleId,
  titleAside,
  kickerClassName = "",
  titleClassName = "",
  introClassName = "mt-2 max-w-[70ch] text-body text-ink-2",
  children,
}: {
  kicker: ReactNode;
  title: ReactNode;
  titleId?: string;
  /** Beside the title, outside the h1 (an InfoTooltip button): a control inside a heading is noise in its name. */
  titleAside?: ReactNode;
  kickerClassName?: string;
  titleClassName?: string;
  introClassName?: string;
  /** The intro paragraph's content. */
  children?: ReactNode;
}) {
  return (
    <>
      <p className={`kicker ${kickerClassName}`.trim()}>{kicker}</p>
      {titleAside ? (
        <div className="mt-1.5 flex items-center gap-2">
          <h1 id={titleId} className={`text-title leading-[1.1] tracking-[-0.015em] md:text-title-lg ${titleClassName}`.trim()}>
            {title}
          </h1>
          {titleAside}
        </div>
      ) : (
        <h1 id={titleId} className={`mt-1.5 text-title leading-[1.1] tracking-[-0.015em] md:text-title-lg ${titleClassName}`.trim()}>
          {title}
        </h1>
      )}
      {children ? <p className={introClassName}>{children}</p> : null}
    </>
  );
}
