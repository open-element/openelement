/** Group an openElement error code by its stable family prefix (`OE-ROUTE-006` → `OE-ROUTE`). */
export function errorGroup(code: string): string {
  const match = /^OE[-_]([A-Z]+)/.exec(code);
  return match ? 'OE-' + match[1] : code.split('_')[0] || 'Other';
}

/** Sorted, de-duplicated error codes grouped by family. */
export function groupedErrorCodes(codes: readonly string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const code of [...new Set(codes)].sort()) {
    const key = errorGroup(code);
    const list = groups.get(key) ?? [];
    list.push(code);
    groups.set(key, list);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}
