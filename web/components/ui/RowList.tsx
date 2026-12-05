import type { ReactNode } from "react";

/**
 * A ruled list of two-sided rows (a name on the left, a figure or change mark on the right), or a muted line
 * when there are none. The heading stays with the caller.
 *
 *   <RowList items={rising} rowKey={(r) => r.slug} left={(r) => <Link …>{r.name}</Link>} right={(r) => <ChangeChip … />} />
 *   <RowList items={rows} … listClassName="mt-1 border-t border-line" rowClassName="items-baseline gap-3 py-1.5" empty="None in this range." />
 *
 * Each row is `flex justify-between` over a hairline; `rowClassName` adds alignment, gap, padding and size
 * (default: baseline, 12 px gap, 6 px padding), `listClassName` the list's own margin or top rule, and
 * `emptyClassName` the empty line's. Why: Rising / Falling (home, Over time), the Cards page's movers, the deck
 * page's comparison and the archetype page's labels were five copies of this list.
 */
export default function RowList<T>({
  items,
  rowKey,
  left,
  right,
  empty = "None.",
  listClassName = "",
  rowClassName = "items-baseline gap-3 py-1.5",
  emptyClassName = "py-1 text-ui text-muted",
}: {
  items: T[];
  rowKey: (item: T) => string;
  left: (item: T) => ReactNode;
  right: (item: T) => ReactNode;
  empty?: ReactNode;
  listClassName?: string;
  rowClassName?: string;
  emptyClassName?: string;
}) {
  if (items.length === 0) return <p className={emptyClassName}>{empty}</p>;
  return (
    <ul className={listClassName || undefined}>
      {items.map((item) => (
        <li key={rowKey(item)} className={`flex justify-between border-b border-line ${rowClassName}`}>
          {left(item)}
          {right(item)}
        </li>
      ))}
    </ul>
  );
}
