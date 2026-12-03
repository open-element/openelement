export function median(values: readonly number[]): number {
  if (values.length === 0 || values.some((value) => !Number.isFinite(value))) {
    throw new Error('Missing declared performance sample');
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

export function compareSample(
  route: string,
  key: string,
  before: number,
  now: number | undefined,
  band: number,
): string | null {
  if (now === undefined || !Number.isFinite(now)) return `${route} ${key}: missing declared sample`;
  if (before === 0) {
    // Local scripted-run ceiling, not a field p75 CLS score.
    if (key === 'cls')
      return now > 0.1 ? `${route} ${key}: ${now} exceeds local scripted-run ceiling 0.1` : null;
    return now > 0 ? `${route} ${key}: zero baseline has no declared absolute ceiling` : null;
  }
  const delta = (now - before) / before;
  return delta > band
    ? `${route} ${key}: ${before} → ${now} (+${(delta * 100).toFixed(0)}%)`
    : null;
}
