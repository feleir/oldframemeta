// Small helpers over arrays and maps that several lib modules and pages need. Pure; unit-tested in
// lib/__tests__/collections.test.ts.
//
//   groupBy(prices, (p) => aidKey(p.aid), (p) => p.price)   // Map: archetype key → its list prices

/** Items grouped by key, groups in first-seen order and items in theirs; `value` picks what each group keeps (default: the item). */
export function groupBy<T, K, V = T>(items: Iterable<T>, key: (item: T) => K, value: (item: T) => V = (item) => item as unknown as V): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const item of items) {
    const k = key(item);
    const group = out.get(k);
    if (group) group.push(value(item));
    else out.set(k, [value(item)]);
  }
  return out;
}
