/**
 * A result row's "compare" checkbox (44px target), tied by id to the page's CompareForm, which sends
 * the ticked lists to /compare. Server-rendered; the form attribute links it without wrapping the list. It sits
 * above a row's stretched deck link (components/DeckLink.tsx `stretch`), so the box stays its own 44 px target.
 *   <CompareCheck form="cmp" id={deck.id} label={`${player}'s list`} />
 */
export function CompareCheck({ form, id, label }: { form: string; id: number; label: string }) {
  return (
    <label className="relative z-10 -ml-2.5 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center" title="Tick to compare">
      <input type="checkbox" name="d" value={id} form={form} aria-label={`Compare ${label}`} className="size-[18px] accent-[var(--ink)]" />
    </label>
  );
}
