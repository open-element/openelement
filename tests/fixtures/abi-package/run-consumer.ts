/**
 * C2/C3/C4 — independent precompiled component package harness.
 *
 * Proves the package-boundary half of TSX-21 with a REAL tarball and a FRESH
 * app outside the repository (ADR-0186 §5.1), INDEPENDENTLY of the Router:
 *
 * 1. stage/pack the fixture package (`build-fixture.ts`: branch compiler lane,
 *    generated `componentManifest`, compiled JS + declarations + sheets);
 * 2. create a temp app whose ONLY dependency universe is packed tarballs
 *    (`file:` deps: element/protocol/compiler + `@acme/leaf-kit`), npm-install
 *    it, and assert nothing resolves back into the repository;
 * 3. build SSR + client through the INSTALLED compiler tarball's plugin, feeding
 *    its `generatedComponentModule` capability from the harness-owned
 *    host-contract simulator (`harness/host-contract.js`) — hand-written on
 *    purpose so the compiler/validator contract is proven without trusting the
 *    Router's own discovery; the simulator reads the package manifest and calls
 *    the shared compiler validator (no reimplementation);
 * 4. exercise SSR bytes -> claim -> mount -> update in real Chromium against
 *    the installed tarball's compiled modules, including claim-then-update on
 *    the CLAIMED projection and disconnect/reconnect retention;
 * 5. record the coded fail-closed rows of the C3 matrix — every version,
 *    phase, entry/witness, style, manifest, runtime-copy, server-only and
 *    declaration row, plus the C3-14/C3-15 compatible controls — each on a
 *    MUTATED installed copy, in a FRESH process, with its own green control
 *    first and the "nothing emitted" assertion after the failure;
 * 6. record the C4 TSX-21 row: the consumer-project half (precompiled
 *    package), all phases with runtime probe cleanup counts, and the
 *    TSX-21 negatives by reference to the C3 rows.
 *
 * This harness is NOT the consumer story: the stock consumer app lives in
 * `app/` and consumes the package through the Router with no adapter
 * (`run-stock-consumer.ts`). This file owns the fixture package, the fresh app
 * workload (`harness/app/`) and the host-contract simulator (`harness/`).
 *
 * The harness body is split into cohesive modules (ADR-0189):
 * `harness-core.ts` (constants/bookkeeping/installs/builds/assertions),
 * `browser-phases.ts` (the real-engine phases) and `c3-rows.ts` (the mutated
 * installed-copy matrix); this entry keeps the run, the evidence file and the
 * summary.
 *
 * Run from the repository root:
 *   node tests/fixtures/abi-package/run-consumer.ts [--keep] [--evidence <path>]
 *
 * This is fixture-local qualification, not a supported publishing pipeline
 * (ADR-0186 R4); it qualifies the ACCEPTED package-boundary contract at fixture
 * scope and claims no publication, registry or distribution support.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { buildFixturePackage } from './build-fixture.ts';
import { runBrowserPhases } from './browser-phases.ts';
import { runC3Rows } from './c3-rows.ts';
import {
  COMPILER_TARBALL,
  ELEMENT_TARBALL,
  EVIDENCE_DEFAULT,
  PROTOCOL_TARBALL,
  REPO_ROOT,
  assertClientBuild,
  assertInstallBoundary,
  assertSsrBuild,
  assertTypes,
  checks,
  errorMessage,
  failures,
  git,
  installApp,
  must,
  mutations,
  record,
  runBuild,
  sha256File,
  writeApp,
  writeEvidence,
} from './harness-core.ts';

async function main(): Promise<void> {
  const keep = process.argv.includes('--keep');
  const evidenceFlag = process.argv.indexOf('--evidence');
  const evidencePath =
    evidenceFlag === -1
      ? EVIDENCE_DEFAULT
      : resolve(process.argv[evidenceFlag + 1] ?? EVIDENCE_DEFAULT);

  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-c2-')));
  const evidence: Record<string, unknown> = {
    task: 'PR3 C3+C4 — C3 mismatch matrix and C4 TSX-21 row on the C2 fixture consumer',
    generatedAt: new Date().toISOString(),
    node: process.version,
    commit: git(['rev-parse', 'HEAD']),
    worktree: REPO_ROOT,
    dirtyFiles: git(['status', '--porcelain']).split('\n').filter(Boolean),
    scratch,
  };
  console.log(`C2 scratch: ${scratch}`);
  try {
    // 1. Framework tarballs must postdate HEAD (the consumer qualifies the
    //    packed tree, not the workspace source).
    await assertPackedTarballsFresh([ELEMENT_TARBALL, PROTOCOL_TARBALL, COMPILER_TARBALL]);
    evidence.frameworkTarballs = [ELEMENT_TARBALL, PROTOCOL_TARBALL, COMPILER_TARBALL].map(
      (path) => ({
        path,
        sha256: sha256File(path),
      }),
    );

    // 2. Stage/pack the fixture component package.
    const fixture = buildFixturePackage(scratch);
    evidence.fixture = {
      tarball: fixture.tarball,
      sha256: fixture.tarballSha256,
      tarballFiles: fixture.tarballFiles,
      manifest: fixture.manifest,
    };
    record(
      'fixture package: real tarball',
      `${fixture.manifest.components.length} component rows, ${fixture.tarballFiles.length} files, ` +
        `sha256 ${fixture.tarballSha256.slice(0, 16)}… (no .tsx/.ts payload)`,
    );

    // 3. Fresh app outside the repo, installed from tarballs only.
    const appRoot = join(scratch, 'app');
    mkdirSync(appRoot, { recursive: true });
    const app = writeApp(appRoot, fixture);
    installApp(appRoot);
    assertInstallBoundary(appRoot);

    // 4. Green control: SSR + client builds through the installed compiler.
    const client = await runBuild(app.root, {
      name: 'client',
      entry: app.entryClient,
      ssr: false,
      boundary: true,
      duplicateGuard: true,
    });
    must(client.chunks.length > 0, 'the client build produced no chunk');
    assertClientBuild(app, client);
    evidence.clientBuild = {
      chunks: client.chunks.map((chunk) => ({
        fileName: chunk.fileName,
        bytes: chunk.code.length,
      })),
      assets: client.assets.map((asset) => ({
        fileName: asset.fileName,
        bytes: asset.source.length,
      })),
      moduleCount: client.moduleIds.length,
    };

    const ssr = await runBuild(app.root, {
      name: 'entry-server',
      entry: app.entryServer,
      ssr: true,
      boundary: false,
    });
    const serverHtml = await assertSsrBuild(app, ssr);
    evidence.ssrBuild = {
      chunks: ssr.chunks.map((chunk) => ({ fileName: chunk.fileName, bytes: chunk.code.length })),
      htmlBytes: serverHtml.length,
      html: serverHtml.slice(0, 400),
    };

    // 5. Consumer-project types against the packaged declarations.
    assertTypes(app);

    // 6. Browser phases: SSR bytes -> claim -> mount -> update.
    await runBrowserPhases(app, serverHtml, evidence);

    // 7. C3 rows on mutated installed copies (fresh process per row).
    runC3Rows(app, fixture);

    // C4: the TSX-21 row identity, the contract half exercised, and the
    // negatives by reference (the C3 rows above) — never re-implemented here.
    evidence.c4 = {
      row: 'TSX-21',
      half: 'cross-module component recipe / precompiled ABI (packaged tarball)',
      consumer: 'fresh app outside the repository; file: tarball deps only',
      phases: [
        'ssr',
        'mount',
        'claim',
        'update',
        'dispose',
        'claim-then-update',
        'disconnect/reconnect',
      ],
      engine: 'chromium only (see evidence.browser.version)',
      negatives: mutations
        .filter((row) => row.expected !== 'build passes')
        .map((row) => `${row.row} -> ${row.observed}`),
      compatibleControls: mutations
        .filter((row) => row.expected === 'build passes')
        .map((row) => row.row),
    };
  } finally {
    evidence.checks = checks;
    evidence.mutations = mutations;
    evidence.failures = failures;
    writeEvidence(evidencePath, evidence);
    console.log(`evidence written: ${evidencePath}`);
    if (keep) console.log(`kept scratch: ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }

  const unrun = checks.filter((check) => check.status === 'UNRUN').length;
  const c3Rows = mutations.filter((row) => row.row.startsWith('C3-'));
  const extraRows = mutations.filter((row) => !row.row.startsWith('C3-'));
  console.log(
    `\nC2/C3 summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
      `${c3Rows.filter((row) => row.status === 'PASS').length}/${c3Rows.length} C3 rows PASS, ` +
      `${extraRows.length} extra row(s) PASS, ${unrun} UNRUN, ${failures.length} FAIL`,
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
