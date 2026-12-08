/**
 * Process-lifetime warn-once dedupe flags (audit DES-02, guard).
 *
 * Warn-once is process-lifetime BY DESIGN (a multi-pass build/dev scan must not
 * repeat the same advisory; #925, #960). The audit's concern was that the
 * family had inconsistent ownership/reset boundaries:
 *
 * - the default-CORS advisory now dedupes through the shared element
 *   `warnOnce` helper (the same process-wide key set the element runtime's
 *   conditional warnings use), so one `resetWarnOnceForTests()` restores the
 *   whole direct-log class;
 * - the route scan's structured notes are a DIFFERENT delivery contract — they
 *   are collected and drained into the build-diagnostics envelope channel
 *   (#1612), not logged at record time — so they keep scanner-owned key sets
 *   with an explicit `resetRouteScanDiagnosticsForTests()` boundary.
 *
 * These rows pin both boundaries as consumer forms: the flags survive a drain
 * (no repeat within one process), and the explicit reset re-arms them.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import {
  resetRouteScanDiagnosticsForTests,
  scanRoutes,
  takeRouteScanDiagnostics,
} from '../src/vite/internal/ssg/route-scanner.ts';
import { resetWarnOnceForTests } from '../../element/src/internal/core/logger.ts';
import { basicRoutes } from './entry-renderer-testlib.ts';

beforeEach(() => {
  resetWarnOnceForTests();
  resetRouteScanDiagnosticsForTests();
});

/** Run `body` with console.warn captured; returns the captured messages. */
function captureWarn(body: () => void): string[] {
  const messages: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => messages.push(args.map(String).join(' '));
  try {
    body();
  } finally {
    console.warn = original;
  }
  return messages;
}

/** Run `body` with console.info captured; returns the captured messages. */
async function captureInfo(body: () => Promise<void>): Promise<string[]> {
  const messages: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => messages.push(args.map(String).join(' '));
  try {
    await body();
  } finally {
    console.info = original;
  }
  return messages;
}

test('the shared warn-once helper dedupes the default-CORS advisory per process (DES-02)', () => {
  const descriptor = buildEntryDescriptor(basicRoutes, { middleware: { cors: true } });
  const first = captureWarn(() => {
    renderEntry(descriptor);
    // The entry is generated twice per process (placeholder pass, then the
    // real route pass): the advisory must appear once.
    renderEntry(descriptor);
  });
  expect(first.filter((line) => line.includes('middleware.corsOrigin'))).toHaveLength(1);

  // The shared helper's reset is the one test-isolation boundary: the advisory
  // re-arms on the same key set the element runtime uses.
  resetWarnOnceForTests();
  const afterReset = captureWarn(() => renderEntry(descriptor));
  expect(afterReset.filter((line) => line.includes('middleware.corsOrigin'))).toHaveLength(1);

  // Explicit configuration and the dev-server opt-out stay silent (same flag,
  // different call-site guards).
  const explicit = buildEntryDescriptor(basicRoutes, {
    middleware: { cors: true, corsOrigin: 'https://example.com' },
  });
  expect(captureWarn(() => renderEntry(explicit))).toEqual([]);
  const devSilent = buildEntryDescriptor(basicRoutes, {
    middleware: { cors: true, warnOnDefaultCors: false },
  });
  expect(captureWarn(() => renderEntry(devSilent))).toEqual([]);
});

test('the route scan keeps a collected note deduped across passes until its reset (DES-02)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-warn-once-'));
  try {
    const missingRoutes = join(root, 'no-such-routes');
    await scanRoutes(missingRoutes);
    expect(
      takeRouteScanDiagnostics().filter((note) => note.code === 'OE_SCAN_ROUTES_DIR_MISSING'),
      'the first pass reports the missing directory',
    ).toHaveLength(1);

    // Same resolved path, different spelling: the process-lifetime key set
    // suppresses the second note — even across a drain (the drain only takes
    // the records; the keys survive by design).
    await scanRoutes(join(root, '.', 'no-such-routes'));
    expect(takeRouteScanDiagnostics()).toEqual([]);

    resetRouteScanDiagnosticsForTests();
    await scanRoutes(missingRoutes);
    expect(
      takeRouteScanDiagnostics().filter((note) => note.code === 'OE_SCAN_ROUTES_DIR_MISSING'),
      'the explicit reset re-arms the note',
    ).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the orphaned-tagName info note has its own explicit reset boundary (DES-02)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-warn-once-'));
  try {
    const routesDir = join(root, 'routes');
    await mkdir(routesDir, { recursive: true });
    await writeFile(
      join(routesDir, 'orphan.tsx'),
      `import { definePage } from '@openelement/router';

export const tagName = 'orphan-page';

export default definePage({
  render() {
    return <main>orphan</main>;
  },
});
`,
    );

    const first = await captureInfo(async () => {
      await scanRoutes(routesDir);
      await scanRoutes(join(root, '.', 'routes'));
    });
    expect(
      first.filter((line) => line.includes('ignored for registration')),
      'one note per file per process',
    ).toHaveLength(1);
    // The info note is not an envelope record; draining the collector is not
    // its boundary.
    takeRouteScanDiagnostics();

    resetRouteScanDiagnosticsForTests();
    const afterReset = await captureInfo(async () => {
      await scanRoutes(routesDir);
    });
    expect(
      afterReset.filter((line) => line.includes('ignored for registration')),
      'the explicit reset re-arms the note',
    ).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
