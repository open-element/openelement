/**
 * A18-04 I2/I6 — the STOCK Router consumes a PRECOMPILED component package.
 *
 * Proves the product path, not the fixture-adapter path: a fresh app outside
 * the repository, installed from PACKED tarballs only, with
 *   - NO hand-written host adapter (no `host-adapter.js`, no
 *     `validateComponentPackage` call in app code),
 *   - NO workspace alias (all OpenElement/component deps are `file:` tarballs
 *     and must resolve inside the fresh app),
 * builds and renders a component package produced by the I1 producer entry
 * through the Router's OWN resolver-driven recipe scan.
 *
 * Rows:
 *  1. green stock build (client + SSG): exit 0, the emitted client bundle
 *     carries the packaged module, the prerendered HTML carries the packaged
 *     component's SSR content, and the instance directory contains no adapter;
 *  2. declared-entry row (ADR-0186 D-3): a package whose declared entry name is
 *     NOT the `__oe_component_<Name>` convention still builds — the consumer
 *     imports the DECLARED entry, never a re-derived name;
 *  3. packaged TypeScript declarations on the stock path (A18-04 I4): the
 *     fresh app's own tsc reads the producer-emitted `.d.ts` through the
 *     published entry, wrong props fail the same compile with the TypeScript
 *     error, and a missing declaration fails closed (never a silent `any`);
 *  3c. the three-engine stock-path LIFECYCLE matrix (A18-04 I5): the same
 *     packed app driven in Chromium + Firefox + WebKit through
 *     SSR -> claim -> update -> dispose for light and shadow roots (see
 *     `stock-browser-lifecycle.ts`);
 *  4. fail-closed matrix through the stock build (fresh process per row,
 *     un-mutated green control first): manifest missing, schema/ABI/runtime
 *     mismatch, phase set, declared-entry witness mismatch, entry shape tamper,
 *     row/artifact disagreement, stale package identity, style missing — each
 *     with its coded diagnostic and the "nothing emitted" assertion;
 *  5. an installed-but-unused package with a broken manifest does not fail the
 *     build (reachability-bounded discovery);
 *  6. dev server (stock `oe dev`): serves the same page with the packaged
 *     component's SSR content, serves the transformed island importing the
 *     DECLARED entry, updates an island that composes the package component,
 *     picks up a changed installed manifest on the scan-refresh path, and
 *     reports the coded diagnostic on a broken one.
 *
 * Run from the repository root (packed tarballs must postdate HEAD):
 *   pnpm --dir tools/release run pack:dry-run
 *   node tests/fixtures/abi-package/run-stock-consumer.ts [--keep] [--evidence <path>]
 *
 * This harness qualifies the package-boundary CONSUMER half through the stock
 * app fixture in `app/` (the story a real application follows); the A18-04 I3
 * style-DELIVERY row set (`stock-style-delivery.ts`) and the I4 declaration row
 * set (`stock-declarations.ts`) run over the SAME app in the same pass. The
 * independent
 * ABI proof (`run-consumer.ts`) keeps its own harness-owned host-contract
 * simulator under `harness/`; that file is not a consumer requirement and not
 * part of `app/`.
 *
 * ADR-0189 split of the former 1098-line driver: the stage modules are
 * `stock-app.ts` (fresh-app contract + green build rows), `negative-matrix.ts`
 * (fail-closed matrix + unused-package row), `dev-rows.ts` (dev server rows),
 * with the shared fresh-app/installed-copy plumbing in
 * `stock-consumer-support.ts` (also used by the I3/I4/I5 row sets), the I4
 * declaration rows in `stock-declarations.ts` and the I5 three-engine lifecycle
 * rows in `stock-browser-lifecycle.ts`.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { buildFixturePackage } from './build-fixture.ts';
import { assertDevColdStartRow, runDevRows } from './dev-rows.ts';
import { assertUnusedBrokenPackageRow, runNegativeRows } from './negative-matrix.ts';
import { assertDeclarationRows } from './stock-declarations.ts';
import { runStockBrowserMatrix } from './stock-browser-lifecycle.ts';
import {
  assertDeclaredEntryRow,
  assertGreenBuild,
  assertInstallBoundary,
  assertNoHandWrittenAdapter,
} from './stock-app.ts';
import {
  EVIDENCE_DEFAULT,
  REPO_ROOT,
  TARBALLS,
  backupInstalledPackage,
  checks,
  errorMessage,
  failures,
  installApp,
  record,
  rows,
  sha256File,
  writeEvidence,
  writeStockApp,
  type StockApp,
} from './stock-consumer-support.ts';
import { runStockStyleDeliveryRows } from './stock-style-delivery.ts';

// ─── main ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const keep = process.argv.includes('--keep');
  const evidenceFlag = process.argv.indexOf('--evidence');
  const evidencePath =
    evidenceFlag === -1
      ? EVIDENCE_DEFAULT
      : resolve(process.argv[evidenceFlag + 1] ?? EVIDENCE_DEFAULT);

  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-stock-')));
  const evidence: Record<string, unknown> = {
    task: 'A18-04 I2/I3/I4/I5/I6 — stock Router consumes a precompiled component package; the fixture app is the stock story (no adapter, no alias), including the three-engine lifecycle matrix',
    generatedAt: new Date().toISOString(),
    node: process.version,
    commit: spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).stdout?.trim(),
    worktree: REPO_ROOT,
    dirtyFiles: (
      spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8' }).stdout ??
      ''
    )
      .split('\n')
      .filter(Boolean),
    scratch,
  };
  console.log(`A18-04 I2/I3/I4/I5 stock consumer scratch: ${scratch}`);
  let app: StockApp | undefined;
  let backup = '';
  try {
    await assertPackedTarballsFresh([
      TARBALLS.element,
      TARBALLS.protocol,
      TARBALLS.compiler,
      TARBALLS.router,
    ]);
    evidence.tarballs = Object.fromEntries(
      Object.entries(TARBALLS).map(([name, path]) => [name, { path, sha256: sha256File(path) }]),
    );

    // 1. Stage/pack the fixture component package with the I1 producer entry.
    const fixture = buildFixturePackage(scratch);
    evidence.fixture = {
      tarball: fixture.tarball,
      sha256: fixture.tarballSha256,
      tarballFiles: fixture.tarballFiles,
      manifest: fixture.manifest,
    };
    record(
      'fixture package: I1 producer tarball',
      `${fixture.manifest.components.length} component rows, ${fixture.tarballFiles.length} files, ` +
        `sha256 ${fixture.tarballSha256.slice(0, 16)}…`,
    );

    // 2. Fresh app outside the repo, installed from packed tarballs only.
    const appRoot = join(scratch, 'app');
    app = writeStockApp(appRoot, fixture.tarball);
    installApp(appRoot);
    assertInstallBoundary(app);
    assertNoHandWrittenAdapter(app);
    backup = join(scratch, 'leaf-kit-installed-backup');
    backupInstalledPackage(app, backup);

    // 3. Green stock build.
    assertGreenBuild(app);

    // 3a. A18-04 I4: the packaged declarations on the stock path (positive,
    // wrong-props and missing-declaration rows over the SAME installed app).
    assertDeclarationRows(app, fixture.tarballFiles);

    // 3b (I5). The three-engine stock-path lifecycle over the SAME built app
    // (light + shadow roots, independent instances, reconnect, rollback,
    // styles before/after activation, #1846/#1847 regression rows).
    await runStockBrowserMatrix(app);

    // 3c. A18-04 I3: the composed package sheets' delivery (asset/link/manifest,
    // shadow DSD link, local non-regression, coded refusals, browser pre/post
    // claim, dev resources).
    await runStockStyleDeliveryRows(app, backup, fixture.packageRoot);

    // 4. ADR-0186 D-3: the declared entry is what the consumer imports.
    assertDeclaredEntryRow(app, backup);

    // 5. Reachability-bounded discovery: unused package never fails a build.
    assertUnusedBrokenPackageRow(app);

    // 6. Fail-closed matrix through the stock build.
    runNegativeRows(app, backup);

    // 7. Dev server rows.
    const dev = await runDevRows(app, backup);

    // 8. Cold dev start fail-closed.
    assertDevColdStartRow(app, backup);

    evidence.dev = { port: dev.port };
    evidence.installBoundary = {
      app: realpathSync(app.root),
      repo: realpathSync(REPO_ROOT),
    };
  } finally {
    evidence.checks = checks;
    evidence.rows = rows;
    evidence.failures = failures;
    writeEvidence(evidencePath, evidence);
    console.log(`evidence written: ${evidencePath}`);
    if (keep) console.log(`kept scratch: ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }

  const passedRows = rows.filter((row) => row.status === 'PASS').length;
  console.log(
    `\nA18-04 I2/I3/I4/I5 stock summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
      `${passedRows}/${rows.length} row(s) PASS, ${failures.length} FAIL`,
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    process.exitCode = 1;
  }
}

await main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
