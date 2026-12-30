/**
 * What the selected things have in common: the one value they all give, or undefined when they differ. A panel that
 * showed the first one's as everybody's said something false, and typing that same value to make them equal did nothing.
 */
export function common<T, V>(items: readonly T[], of: (item: T) => V): V | undefined {
  if (items.length === 0) return undefined;
  const first = of(items[0]!);
  return items.every((item) => Object.is(of(item), first)) ? first : undefined;
}
