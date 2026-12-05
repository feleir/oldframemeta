/**
 * Small statistics helpers (pure functions).
 *
 *   twoProportionZ(nA, totalA, nB, totalB) -> z score of the change in proportion (B vs A)
 *   isSignificant(nA, totalA, nB, totalB, z = 1.96) -> true when |z| >= z (95% two-sided)
 */

export function twoProportionZ(nA: number, totalA: number, nB: number, totalB: number): number {
  if (!totalA || !totalB) return 0;
  const pA = nA / totalA;
  const pB = nB / totalB;
  const p = (nA + nB) / (totalA + totalB);
  const se = Math.sqrt(p * (1 - p) * (1 / totalA + 1 / totalB));
  return se ? (pB - pA) / se : 0;
}

export function isSignificant(nA: number, totalA: number, nB: number, totalB: number, z = 1.96): boolean {
  return Math.abs(twoProportionZ(nA, totalA, nB, totalB)) >= z;
}
