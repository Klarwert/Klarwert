/** Gespeicherte Reihenfolge. Was es nicht mehr gibt, fällt weg. Neues steht hinter seinem üblichen Vorgänger. */
export function mergeOrder<T extends string>(stored: string, defaults: readonly T[]): T[] {
  const order = [...new Set(stored.split(","))].filter((key): key is T => (defaults as readonly string[]).includes(key));
  defaults.forEach((key, i) => {
    if (order.includes(key)) return;
    const before = defaults.slice(0, i).reverse().find((other) => order.includes(other));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, key);
  });
  return order;
}

/** Verschiebt einen Eintrag an die Stelle eines anderen. */
export function moveTo<T>(order: readonly T[], item: T, target: T): T[] {
  const to = order.indexOf(target);
  const rest = order.filter((other) => other !== item);
  if (to < 0 || rest.length === order.length) return [...order];
  rest.splice(to, 0, item);
  return rest;
}
