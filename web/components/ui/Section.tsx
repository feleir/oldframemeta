import type { ReactNode } from "react";

/**
 * A page section: the 2 px ink rule (`.panel`), an h2 the section is labelled by, an optional muted note under
 * it and an optional `aside` (controls) to the right of the heading, wrapping under it on narrow screens.
 *
 *   <Section id="prices-h" title="Price moves" note="Cheapest printing, now vs a month ago.">…</Section>
 *   <Section id="h-sm" title="Top 8 archetypes" note={…} aside={<Segmented … />} headClassName="mb-4 …">…</Section>
 *
 * `id` is the heading's id (the section's aria-labelledby, and the #anchor links use); `sectionId` puts an id
 * on the section itself. `size`: "lg" 24 → 27 px (most sections), "md" 20 → 24 px, "sm" 20 px (side columns),
 * "flat" 24 px (article pages), "none" (titleClassName sets it).
 * `as="aside"` for a complementary block. Why: the section/aria-labelledby/h2/note pattern was written out by
 * hand ~50 times, with the heading sizes drifting.
 */
const TITLE = {
  lg: "text-heading leading-[1.2] md:text-heading-lg",
  md: "text-subhead leading-[1.25] md:text-heading",
  sm: "text-subhead leading-[1.25]",
  flat: "text-heading leading-[1.2]", // 24 px at every width (the article pages)
  none: "", // titleClassName sets it all (a one-off size, or sr-only)
} as const;

export default function Section({
  id,
  title,
  note,
  aside,
  size = "lg",
  as: Tag = "section",
  sectionId,
  className = "",
  titleClassName = "",
  noteClassName = "mt-1 max-w-[80ch]",
  headClassName = "flex flex-wrap items-start justify-between gap-3",
  children,
}: {
  id: string;
  title: ReactNode;
  note?: ReactNode;
  aside?: ReactNode;
  size?: keyof typeof TITLE;
  as?: "section" | "aside";
  sectionId?: string;
  className?: string;
  titleClassName?: string;
  /** Margins and width of the note (default mt-1 max-w-[80ch]). */
  noteClassName?: string;
  /** The row holding the heading and `aside`. */
  headClassName?: string;
  children?: ReactNode;
}) {
  const head = (
    <>
      <h2 id={id} className={`${TITLE[size]} ${titleClassName}`.trim()}>
        {title}
      </h2>
      {note ? <p className={`${noteClassName} text-ui text-muted`}>{note}</p> : null}
    </>
  );
  return (
    <Tag id={sectionId} aria-labelledby={id} className={`panel pt-3 ${className}`.trim()}>
      {aside ? (
        // With a note the heading and note stack in one column; a lone heading sits in the row itself.
        <div className={headClassName}>
          {note ? <div className="min-w-0">{head}</div> : head}
          {aside}
        </div>
      ) : (
        head
      )}
      {children}
    </Tag>
  );
}
