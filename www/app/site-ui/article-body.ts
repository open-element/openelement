/** Preserve published fragments, including occupied layout and section IDs. */
export function slugifyHeadingId(label: string, usedIds: Set<string>): string {
  const stem =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/(^-|-$)/g, '') || 'section';
  let candidate = stem;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${stem}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}
