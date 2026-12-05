import Link from "next/link";
import { Arrow } from "@/components/ui/Glyph";

/**
 * "← Previous · Page 2 of 7 · Next →" under a paged list; nothing when there is one page.
 *
 *   <Pager page={at} pages={pages} href={(n) => self({ page: n > 1 ? String(n) : null })} />
 *   <Pager … prev="Newer" next="Older" />            the deck search (newest first)
 *
 * `page` is clamped to 1…pages (a URL may ask for more). Why: Rogue and the deck search each wrote it out.
 */
export default function Pager({
  page,
  pages,
  href,
  prev = "Previous",
  next = "Next",
}: {
  page: number;
  pages: number;
  href: (n: number) => string;
  prev?: string;
  next?: string;
}) {
  if (pages <= 1) return null;
  const at = Math.min(Math.max(1, page), pages);
  return (
    <nav aria-label="Result pages" className="flex items-center gap-4 border-t border-line py-3 text-ui">
      {at > 1 && (
        <Link prefetch={false} className="link" href={href(at - 1)}>
          <Arrow dir="left" /> {prev}
        </Link>
      )}
      <span className="meta">
        Page {at} of {pages}
      </span>
      {at < pages && (
        <Link prefetch={false} className="link" href={href(at + 1)}>
          {next} <Arrow />
        </Link>
      )}
    </nav>
  );
}
