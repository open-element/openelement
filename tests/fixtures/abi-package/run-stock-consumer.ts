/** Qualify the component package through a fresh installation of the packed Router. */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-tarballs.ts';
import { spawnCommand } from '../../../tools/lib/node-command.ts';
import { vpExecutable, vpTaskArgv } from '../../../tools/repo/vp-run-form.ts';
import { buildFixturePackage } from './build-fixture.ts';
import { assertDevColdStartRow, runDevRows } from './dev-rows.ts';
import { assertUnusedBrokenPackageRow, runNegativeRows } from './negative-matrix.ts';
import { assertDeclarationRows } from './stock-declarations.ts';
import { runStockBrowserMatrix } from './stock-browser-lifecycle.ts';
import { assertDeclaredEntryRow, assertGreenBuild, assertInstallBoundary } from './stock-app.ts';
import {
  EVIDENCE_DEFAULT,
  REPO_ROOT,
  TARBALLS,
  backupInstalledPackage,
  checks,
  errorMessage,
  fail,
  failures,
  installApp,
  record,
  rows,
  sha256File,
  writeEvidence,
  writeStockApp,
} from './stock-consumer-support.ts';
import { runStockStyleDeliveryRows } from './stock-style-delivery.ts';

// ─── main ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const keep = process.argv.includes('--keep');
  const chromiumOnly = process.argv.includes('--chromium-only');
  const evidenceFlag = process.argv.indexOf('--evidence');
  const evidencePath =
    evidenceFlag === -1
      ? EVIDENCE_DEFAULT
      : resolve(process.argv[evidenceFlag + 1] ?? EVIDENCE_DEFAULT);

  const evidence: Record<string, unknown> = {
    task: 'Stock Router consumes a precompiled component package',
    generatedAt: new Date().toISOString(),
    node: process.version,
    worktree: REPO_ROOT,
  };
  let scratch: string | undefined;
  try {
    evidence.commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    evidence.dirtyFiles = execFileSync('git', ['status', '--porcelain'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
    const docsBuild = await spawnCommand(vpExecutable(REPO_ROOT), {
      cwd: REPO_ROOT,
      args: vpTaskArgv('openelement', 'site:build').slice(1),
      stdin: 'null',
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (!docsBuild.success)
      fail('Candidate error reference', `site:build exited ${docsBuild.code}`);
    const errorsPage = join(REPO_ROOT, 'www/dist-public/errors/index.html');

    // The dev rows watch this tree. Native realpath expands Windows TEMP's 8.3 alias.
    scratch = realpathSync.native(
      mkdtempSync(join(realpathSync.native(tmpdir()), 'oe-abi-stock-')),
    );
    evidence.scratch = scratch;
    console.log(`A18-04 I2/I3/I4/I5 stock consumer scratch: ${scratch}`);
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
    const fixture = await buildFixturePackage(scratch);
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
    const app = writeStockApp(appRoot, fixture.tarball);
    installApp(appRoot);
    assertInstallBoundary(app);
    const backup = join(scratch, 'leaf-kit-installed-backup');
    backupInstalledPackage(app, backup);

    // 3. Green stock build.
    assertGreenBuild(app);

    // 3a. A18-04 I4: the packaged declarations on the stock path (positive,
    // wrong-props and missing-declaration rows over the SAME installed app).
    assertDeclarationRows(app, fixture.tarballFiles);

    // 3b (I5). The three-engine stock-path lifecycle over the SAME built app
    // (light + shadow roots, independent instances, reconnect, rollback,
    // styles before/after activation, #1846/#1847 regression rows).
    await runStockBrowserMatrix(app, chromiumOnly);

    // 3c. A18-04 I3: the composed package sheets' delivery (asset/link/manifest,
    // shadow DSD link, local non-regression, coded refusals, browser pre/post
    // claim, dev resources).
    await runStockStyleDeliveryRows(app, backup, fixture.packageRoot);

    // 4. ADR-0186 D-3: the declared entry is what the consumer imports.
    assertDeclaredEntryRow(app, backup);

    // 5. Reachability-bounded discovery: unused package never fails a build.
    assertUnusedBrokenPackageRow(app);

    // 6. Fail-closed matrix through the stock build.
    await runNegativeRows(app, backup, errorsPage);

    // 7. Dev server rows.
    const dev = await runDevRows(app, backup);

    // 8. Cold dev start fail-closed.
    await assertDevColdStartRow(app, backup);

    evidence.dev = { port: dev.port };
    evidence.installBoundary = {
      app: realpathSync(app.root),
      repo: realpathSync(REPO_ROOT),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!failures.includes(message)) failures.push(message);
    throw error;
  } finally {
    evidence.checks = checks;
    evidence.rows = rows;
    evidence.failures = failures;
    try {
      writeEvidence(evidencePath, evidence);
      console.log(`evidence written: ${evidencePath}`);
    } finally {
      if (scratch !== undefined) {
        if (keep) console.log(`kept scratch: ${scratch}`);
        else rmSync(scratch, { recursive: true, force: true });
      }
    }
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
