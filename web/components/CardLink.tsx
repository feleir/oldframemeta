import Link from "next/link";
import type { ReactNode } from "react";
import CardHover from "@/components/CardHover";
import type { GameFormat } from "@/lib/formats";
import { cardPath } from "@/lib/routes";

/**
 * A link to a card's page: the URL (lib/routes.ts cardPath, with the page's filters in `query`), a Next link
 * without prefetch, the site's card-name styles and, given `image`, the card preview on hover / focus / tap
 * (CardHover; `image` null: no preview, the link alone).
 *
 *   <CardLink name={r.name} format={format} query={query} image={r.image_normal} className="truncate font-semibold" />
 *   <CardLink name={c.card} format={format} tone="link" />                     underlined like body links
 *   <CardLink name={k.name} format={f} tone="block" title={credit}><img … /></CardLink>
 *
 * `tone`: "ink" (default: ink, underlined on hover), "inherit" (the surrounding colour, underlined on hover),
 * "link" (`.link`), "block" (a block around an image). The text is the name unless children are given. Why:
 * card names were linked ~30 ways (plain <a> or Link, a dozen class variants, the preview sometimes).
 */
const TONE = {
  ink: "text-ink hover:underline hover:underline-offset-[3px]",
  inherit: "hover:underline", // the colour around it (links inherit it: Tailwind preflight)
  link: "link",
  block: "block",
} as const;

export default function CardLink({
  name,
  format,
  query,
  image,
  tone = "ink",
  className = "",
  title,
  children,
}: {
  name: string;
  format?: GameFormat;
  query?: string;
  /** The card image for the preview; leave out for no preview. */
  image?: string | null;
  tone?: keyof typeof TONE;
  className?: string;
  title?: string;
  children?: ReactNode;
}) {
  const link = (
    <Link prefetch={false} href={cardPath(name, format, query)} className={`${className} ${TONE[tone]}`.trim()} title={title}>
      {children ?? name}
    </Link>
  );
  return image === undefined ? (
    link
  ) : (
    <CardHover image={image} alt={name}>
      {link}
    </CardHover>
  );
}
