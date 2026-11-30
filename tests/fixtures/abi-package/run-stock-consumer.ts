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
 *  3. fail-closed matrix through the stock build (fresh process per row,
 *     un-mutated green control first): manifest missing, schema/ABI/runtime
 *     mismatch, phase set, declared-entry witness mismatch, entry shape tamper,
 *     row/artifact disagreement, stale package identity, style missing — each
 *     with its coded diagnostic and the "nothing emitted" assertion;
 *  4. an installed-but-unused package with a broken manifest does not fail the
 *     build (reachability-bounded discovery);
 *  5. dev server (stock `oe dev`): serves the same page with the packaged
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
 * style-DELIVERY row set (`stock-style-delivery.ts`) runs over the SAME app in
 * the same pass. It makes no claim about type delivery (I4). The independent
 * ABI proof (`run-consumer.ts`) keeps its own harness-owned host-contract
 * simulator under `harness/`; that file is not a consumer requirement and not
 * part of `app/`.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { buildFixturePackage } from './build-fixture.ts';
import { runStockStyleDeliveryRows } from './stock-style-delivery.ts';
import {
  APP_SOURCE_DIR,
  EVIDENCE_DEFAULT,
  REPO_ROOT,
  TARBALLS,
  backupInstalledPackage,
  checks,
  clientChunkText,
  errorMessage,
  failures,
  fail,
  freePort,
  httpGet,
  installApp,
  leafRow,
  listFiles,
  mutateInstalledPackage,
  must,
  readJson,
  record,
  recordRow,
  restoreInstalledPackage,
  rows,
  runStockBuild,
  setIslandLabel,
  sha256File,
  startDevServer,
  waitFor,
  writeEvidence,
  writeFile,
  writeStockApp,
  type MutationTarget,
  type StockApp,
} from './stock-consumer-support.ts';

/** Every framework/component dependency resolves inside the fresh app, never into the repo. */
function assertInstallBoundary(app: StockApp): void {
  const repoPrefix = `${realpathSync(REPO_ROOT)}${sep}`;
  for (const name of [
    '@openelement/element',
    '@openelement/protocol',
    '@openelement/compiler',
    '@openelement/router',
    '@acme/leaf-kit',
  ]) {
    const installed = realpathSync(join(app.root, 'node_modules', ...name.split('/')));
    must(
      !`${installed}${sep}`.startsWith(repoPrefix),
      `packed dependency ${name} resolved into the repository: ${installed}`,
    );
    must(
      `${installed}${sep}`.startsWith(`${realpathSync(app.root)}${sep}`),
      `packed dependency ${name} resolved outside the fresh app: ${installed}`,
    );
  }
  const pkg = readJson<{ dependencies: Record<string, string> }>(join(app.root, 'package.json'));
  // Every framework/component dependency is a packed tarball; vite is the
  // framework's peer TOOLCHAIN (installed from the registry like any app's dev
  // dependency), never a source of the tested product path.
  for (const name of [
    '@openelement/element',
    '@openelement/protocol',
    '@openelement/compiler',
    '@openelement/router',
    '@acme/leaf-kit',
  ]) {
    const specifier = pkg.dependencies[name];
    must(
      specifier !== undefined && specifier.startsWith('file:'),
      `app dependency ${name} is not a file: tarball: ${String(specifier)}`,
    );
  }
  record(
    'fresh app: repository boundary',
    'element/protocol/compiler/router/leaf-kit resolve inside the temp app; all runtime deps are file: tarballs',
  );
}

/**
 * The consumer supplies NO package I/O: no adapter file, no validator call and
 * no package-manifest read in app code. This is the I6 retirement assertion:
 * the same must hold for the fixture source itself (`app/`), not only for the
 * copy installed into the temp app.
 */
function assertNoHandWrittenAdapter(app: StockApp): void {
  for (const root of [APP_SOURCE_DIR, app.root]) {
    must(
      !existsSync(join(root, 'host-adapter.js')) && !existsSync(join(root, 'host-contract.js')),
      `the stock consumer must not ship a host adapter/host-contract file (${root})`,
    );
  }
  const appSources = listFiles(app.root).filter(
    (file) =>
      (file.endsWith('.ts') ||
        file.endsWith('.tsx') ||
        file.endsWith('.js') ||
        file.endsWith('.mjs')) &&
      !file.includes(`${sep}node_modules${sep}`) &&
      !file.includes(`${sep}dist${sep}`),
  );
  for (const file of appSources) {
    const source = readFileSync(file, 'utf8');
    for (const forbidden of [
      'createHostContractResolver',
      'validateComponentPackage',
      'componentManifest',
      'host-contract',
      'host-adapter',
    ]) {
      must(
        !source.includes(forbidden),
        `the consumer hand-writes the package I/O (${forbidden}) in ${file}`,
      );
    }
  }
  const viteConfig = readFileSync(join(app.root, 'vite.config.ts'), 'utf8');
  must(!viteConfig.includes('alias'), 'the consumer configures a workspace alias');
  must(
    !viteConfig.includes(REPO_ROOT),
    'the consumer config references the repository (a workspace alias by another name)',
  );
  record(
    'consumer: no hand-written adapter, no workspace alias',
    `${appSources.length} app source file(s) carry no package I/O; the fixture app/ source ` +
      'ships no adapter file; vite.config.ts declares no alias',
  );
}

function assertGreenBuild(app: StockApp): void {
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root);
  must(
    outcome.ok,
    `the stock build failed:\n${outcome.output.replace(/\s+/g, ' ').slice(0, 2500)}`,
  );
  const html = readFileSync(join(app.root, 'dist/index.html'), 'utf8');
  for (const expected of [
    '<p class="leaf">',
    '<!--oe:t:0-->hello<!--oe:/t:0-->',
    '<div class="card">',
  ]) {
    must(
      html.includes(expected),
      `the prerendered HTML misses the packaged component content ${JSON.stringify(expected)}`,
    );
  }
  const chunk = clientChunkText(app.root);
  must(
    chunk.includes('src/leaf.tsx#Leaf'),
    'the client bundle does not carry the installed packaged module (source label missing)',
  );
  must(
    !chunk.includes('__vite-browser-external'),
    'the client bundle contains a browser-external stub',
  );
  record(
    'stock build: packed component renders and bundles (no adapter, no alias)',
    `exit 0, ${html.length} bytes of prerendered HTML, packaged module in the client chunk`,
  );
  recordRow('I2-green', 'build passes', 'build passes', 'PASS');
}

/** ADR-0186 D-3: the consumer imports the DECLARED entry, never a re-derived name. */
function assertDeclaredEntryRow(app: StockApp, backup: string): void {
  mutateInstalledPackage(
    { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
    (mutate) => {
      mutate.moduleText((text) =>
        text.replace('export const __oe_component_Leaf =', 'export const __oe_component_Leaf_v2 ='),
      );
      mutate.manifest((manifest) => {
        leafRow(manifest).entry = '__oe_component_Leaf_v2';
      });
    },
  );
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root);
  const mutatedEntryPresent = readFileSync(app.leafModuleFile, 'utf8').includes(
    '__oe_component_Leaf_v2',
  );
  const rederivedAbsent = !/(?:^|\n)export const __oe_component_Leaf\s*=/.test(
    readFileSync(app.leafModuleFile, 'utf8'),
  );
  must(
    mutatedEntryPresent && rederivedAbsent,
    'the declared-entry mutation did not install the non-convention entry',
  );
  must(
    outcome.ok,
    `a package whose DECLARED entry is not the convention failed to build through the stock ` +
      `consumer (ADR-0186 D-3: the consumer must import the declared entry):\n` +
      outcome.output.replace(/\s+/g, ' ').slice(0, 2000),
  );
  recordRow(
    'I2-declared-entry',
    'build passes (no convention re-derivation)',
    'build passes',
    'PASS',
    'the package exports only __oe_component_Leaf_v2 and the consumer imported it',
  );
  restoreInstalledPackage(app, backup);
}

// ─── fail-closed matrix ────────────────────────────────────────────────────

interface NegativeRow {
  readonly id: string;
  readonly expected: string;
  readonly mutate: () => void;
}

function negativeRows(app: StockApp): NegativeRow[] {
  const target: MutationTarget = {
    manifestFile: app.leafManifestFile,
    moduleFile: app.leafModuleFile,
  };
  return [
    {
      id: 'I2-negative-manifest-missing',
      expected: 'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifestRaw('export const unrelated = 1;\n');
        });
      },
    },
    {
      id: 'I2-negative-entry-witness',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).entry = '__oe_component_Absent';
          });
        });
      },
    },
    {
      id: 'I2-negative-entry-shape',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.moduleText((text) =>
            // A plain (unfrozen) object literal initializer: present but not the
            // frozen ABI v1 wrapper, which is ENTRY_SHAPE (ADR-0186 D-7
            // precedence: a non-object-literal initializer is ENTRY_MISSING).
            text.replace(
              'export const __oe_component_Leaf = Object.freeze({',
              'export const __oe_component_Leaf = {',
            ),
          );
        });
      },
    },
    {
      id: 'I2-negative-schema',
      expected: 'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.schemaVersion = 99;
          });
        });
      },
    },
    {
      id: 'I2-negative-abi',
      expected: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.abiVersion = 2;
          });
        });
      },
    },
    {
      id: 'I2-negative-runtime',
      expected: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            (manifest.runtime as Record<string, unknown>).version = '0.0.0-not-this-build';
          });
        });
      },
    },
    {
      id: 'I2-negative-phase-set',
      expected: 'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).phases = ['mount', 'claim'];
          });
        });
      },
    },
    {
      id: 'I2-negative-stale-identity',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.packageVersion = '9.9.9';
          });
        });
      },
    },
    {
      id: 'I2-negative-row-artifact-disagreement',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).module = '@acme/leaf-kit/other';
          });
        });
      },
    },
    {
      id: 'I2-negative-style-missing',
      expected: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
      mutate: () => {
        rmSync(app.leafStyleFile, { force: true });
      },
    },
  ];
}

function runNegativeRows(app: StockApp, backup: string): void {
  for (const row of negativeRows(app)) {
    restoreInstalledPackage(app, backup);
    // Un-mutated green control first: the discrimination is only meaningful when
    // the copy builds before the single mutation.
    const control = runStockBuild(app.root);
    if (!control.ok) {
      recordRow(row.id, row.expected, 'green control failed', 'FAIL');
      fail(
        row.id,
        `the un-mutated installed copy did not build:\n${control.output.slice(0, 1500)}`,
      );
    }
    row.mutate();
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    const codes = row.expected.length === 0 ? [] : [row.expected];
    const matched = codes.every((code) => outcome.output.includes(code));
    const emittedClient = existsSync(join(app.root, 'dist/client'));
    const htmlEmitted = existsSync(join(app.root, 'dist/index.html'));
    if (!outcome.ok && matched && !emittedClient && !htmlEmitted) {
      recordRow(row.id, row.expected, row.expected, 'PASS', 'build failed, nothing emitted');
    } else {
      recordRow(
        row.id,
        row.expected,
        outcome.ok ? 'build passed' : matched ? 'code matched but output emitted' : 'wrong/no code',
        'FAIL',
        outcome.output.replace(/\s+/g, ' ').slice(0, 600),
      );
      failures.push(
        `${row.id}: expected ${row.expected}; output: ${outcome.output.slice(0, 1200)}`,
      );
    }
  }
  restoreInstalledPackage(app, backup);
}

/** A package installed but never composed must never be read nor fail the build. */
function assertUnusedBrokenPackageRow(app: StockApp): void {
  const badRoot = join(app.root, 'node_modules/@bad/unused-kit');
  writeFile(
    join(badRoot, 'package.json'),
    JSON.stringify({
      name: '@bad/unused-kit',
      version: '1.0.0',
      type: 'module',
      exports: { './leaf': './dist/leaf.js', './manifest': './dist/manifest.js' },
    }),
  );
  writeFile(
    join(badRoot, 'dist/leaf.js'),
    'export const __oe_component_Broken = Object.freeze({});\n',
  );
  writeFile(
    join(badRoot, 'dist/manifest.js'),
    'export const componentManifest = { bogus: true };\n',
  );
  try {
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    if (!outcome.ok) {
      recordRow('I2-unused-bad-package', 'build passes', 'build failed', 'FAIL');
      fail(
        'I2-unused-bad-package',
        `an installed but uncomposed package failed the build:\n${outcome.output.slice(0, 1500)}`,
      );
    }
    recordRow(
      'I2-unused-bad-package',
      'build passes',
      'build passes',
      'PASS',
      '@bad/unused-kit is installed with a broken manifest but nothing imports it',
    );
  } finally {
    rmSync(badRoot, { recursive: true, force: true });
  }
}

// ─── dev server ────────────────────────────────────────────────────────────

async function devIslandModule(baseUrl: string): Promise<string> {
  const answer = await httpGet(`${baseUrl}/islands/stock-card.tsx`);
  return answer.status === 200 ? answer.body : '';
}

async function runDevRows(app: StockApp, backup: string): Promise<{ readonly port: number }> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = startDevServer(app.root, port);
  try {
    await waitFor(
      'the dev server to answer /',
      async () => (await httpGet(`${baseUrl}/`)).status === 200,
      90_000,
    );
    const page = await httpGet(`${baseUrl}/`);
    must(page.status === 200, `the dev server answered / with ${page.status}`);
    for (const expected of ['<p class="leaf">', 'hello', '<div class="card">']) {
      must(
        page.body.includes(expected),
        `the dev page misses the packaged component content ${JSON.stringify(expected)}`,
      );
    }
    record(
      'dev: stock server renders the packaged component',
      `${page.body.length} bytes of SSR HTML through the stock dev pipeline`,
    );

    const islandModule = await devIslandModule(baseUrl);
    must(
      islandModule.includes('__oe_component_Leaf'),
      `the dev-transformed island does not import the declared packaged entry:\n${islandModule.slice(0, 800)}`,
    );
    record(
      'dev: transformed island imports the declared entry',
      'the served island module carries `{ __oe_component_Leaf as … }`',
    );

    // Island update: the same page re-renders the composed package component
    // with the edited props.
    setIslandLabel(app.islandFile, 'updated-dev');
    await waitFor(
      'the dev page to carry the updated island prop',
      async () => (await httpGet(`${baseUrl}/`)).body.includes('updated-dev'),
      60_000,
    );
    record(
      'dev: island update re-renders the package component',
      'the edited island prop appears in the dev page within the wait budget',
    );

    // Scan-refresh row: a CHANGED installed manifest (and its matching artifact
    // entry) is picked up by the refresh path — the served island module now
    // imports the new declared entry.
    restoreInstalledPackage(app, backup);
    mutateInstalledPackage(
      { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
      (mutate) => {
        mutate.moduleText((text) =>
          text.replace(
            'export const __oe_component_Leaf =',
            'export const __oe_component_Leaf_v2 =',
          ),
        );
        mutate.manifest((manifest) => {
          leafRow(manifest).entry = '__oe_component_Leaf_v2';
        });
      },
    );
    setIslandLabel(app.islandFile, 'updated-dev-2');
    await waitFor(
      'the dev scan refresh to pick up the changed manifest',
      async () => (await devIslandModule(baseUrl)).includes('__oe_component_Leaf_v2'),
      60_000,
    );
    record(
      'dev: changed manifest is picked up on the scan-refresh path',
      'the re-served island module imports the newly declared entry',
    );

    // Broken-manifest row: the refresh reports the coded diagnostic (fail
    // closed through the dev recovery channel rather than silently accepting
    // the unvalidated package).
    restoreInstalledPackage(app, backup);
    mutateInstalledPackage(
      { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
      (mutate) => {
        mutate.manifest((manifest) => {
          leafRow(manifest).entry = '__oe_component_Absent';
        });
      },
    );
    setIslandLabel(app.islandFile, 'broken-dev');
    await waitFor(
      'the dev server to report the coded broken-manifest diagnostic',
      () => (server.output().includes('OEIR_COMPONENT_PACKAGE_ENTRY_MISSING') ? true : null),
      60_000,
    );
    record(
      'dev: broken manifest fails closed with the coded diagnostic',
      'the scan-refresh path reported OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    );
    return { port };
  } finally {
    await server.stop();
    restoreInstalledPackage(app, backup);
  }
}

/** A COLD dev start against a broken installed package must fail closed. */
function assertDevColdStartRow(app: StockApp, backup: string): void {
  restoreInstalledPackage(app, backup);
  mutateInstalledPackage(
    { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
    (mutate) => {
      mutate.manifest((manifest) => {
        leafRow(manifest).entry = '__oe_component_Absent';
      });
    },
  );
  try {
    // The dev CLI refuses port 0; allocate a real free port (the broken scan
    // fails before the listener would matter).
    const port = spawnSync(
      process.execPath,
      [
        '-e',
        `const {createServer}=require('node:net');const s=createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close();});`,
      ],
      { encoding: 'utf8' },
    ).stdout.trim();
    const result = spawnSync(
      process.execPath,
      [
        join(app.root, 'node_modules/@openelement/router/src/cli/dev.js'),
        '--port',
        port,
        '--host',
        '127.0.0.1',
        '--strictPort',
      ],
      { cwd: app.root, encoding: 'utf8', timeout: 2 * 60_000 },
    );
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (result.status !== 0 && output.includes('OEIR_COMPONENT_PACKAGE_ENTRY_MISSING')) {
      recordRow(
        'I2-dev-cold-start',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        'PASS',
        'the dev server refused to start against the broken package',
      );
    } else {
      recordRow(
        'I2-dev-cold-start',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        result.status === 0 ? 'dev started' : 'no/other diagnostic',
        'FAIL',
        output.replace(/\s+/g, ' ').slice(0, 600),
      );
      failures.push(`I2-dev-cold-start: output: ${output.slice(0, 1200)}`);
    }
  } finally {
    restoreInstalledPackage(app, backup);
  }
}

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
    task: 'A18-04 I2/I3/I6 — stock Router consumes a precompiled component package; the fixture app is the stock story (no adapter, no alias)',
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
  console.log(`A18-04 I2 stock consumer scratch: ${scratch}`);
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

    // 3b. A18-04 I3: the composed package sheets' delivery (asset/link/manifest,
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
    `\nA18-04 I2/I3 stock summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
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
