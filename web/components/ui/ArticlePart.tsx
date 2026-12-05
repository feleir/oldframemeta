import type { ReactNode } from "react";
import Section from "@/components/ui/Section";

export interface ArticlePartProps {
  id: string; // the part's anchor (#id); its heading is #h-id
  title: string;
  className?: string; // the margin between parts: /guide "mt-8", /methodology "mb-8"
  children: ReactNode;
}

/** A titled part of an article page (/guide, /methodology): a flat Section in reading type, linkable by its id. */
export default function ArticlePart({ id, title, className = "", children }: ArticlePartProps) {
  return (
    <Section
      id={`h-${id}`}
      sectionId={id}
      title={title}
      size="flat"
      titleClassName="text-ink"
      className={`${className} scroll-mt-20 space-y-2.5 text-[15px] leading-[1.6] text-ink-2`.trim()}
    >
      {children}
    </Section>
  );
}
