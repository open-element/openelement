/**
 * CLI wrapper for the reference-starter payload measurement (audit S5-10).
 *
 * The measurement and its limits are owned by `reference-payload.ts`; this
 * module used to execute the whole dist measurement at import time, so
 * importing it (a test, a report, a second gate) scanned a built tree and
 * wrote to stdout. It is now a unit with an `import.meta.main` CLI entry.
 */
import { join } from 'node:path';
import process from 'node:process';
import { starterSmokeAppDir } from '../../tests/e2e/starter-smoke/paths.ts';
import {
  REFERENCE_GZIP_LIMITS,
  measureReferencePayload,
  referencePayloadFailures,
} from './reference-payload.ts';

/** Measure the reference starter's built tree; returns the limit failures. */
export async function checkReferencePayload(): Promise<string[]> {
  const measurement = await measureReferencePayload(join(starterSmokeAppDir(), 'dist'));
  const failures = referencePayloadFailures(measurement.totals);
  process.stdout.write(
    JSON.stringify({ limits: REFERENCE_GZIP_LIMITS, ...measurement, failures }, null, 2) + '\n',
  );
  return failures;
}

if (import.meta.main) {
  const failures = await checkReferencePayload();
  for (const failure of failures) console.error(failure);
  process.exitCode = failures.length ? 1 : 0;
}
