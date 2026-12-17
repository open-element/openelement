// Nitro/jiti loads this module under Node. Keep imports relative.
export const NITRO_COMPATIBILITY_DATE = '2026-08-31';

/**
 * Single-source Nitro version for every first-party consumer (fixture
 * proofs, packed-consumer harnesses). The pinned line
 * formally supports the Alpha Vite major in its peer metadata, so no
 * `--legacy-peer-deps` workaround is needed anywhere.
 */
export const NITRO_VERSION = '3.0.260610-beta';

export function assertCompatibilityDate(
  value: string,
  now: Date = new Date(),
  maxAgeDays = 180,
): void {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error(`Invalid Nitro compatibility date: ${value}`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value)
    throw new Error(`Invalid Nitro compatibility date: ${value}`);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const ageDays = (today - date.valueOf()) / 86_400_000;
  if (ageDays < 0) throw new Error(`Nitro compatibility date ${value} is in the future`);
  if (ageDays > maxAgeDays) {
    throw new Error(
      `Nitro compatibility date ${value} is ${Math.floor(
        ageDays,
      )} days old; maximum is ${maxAgeDays}`,
    );
  }
}
