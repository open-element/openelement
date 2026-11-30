/**
 * Stock-app stage of the A18-04 stock consumer harness (ADR-0189 split of
 * run-stock-consumer.ts): the fresh app installed from PACKED tarballs (no
 * adapter, no alias), its green stock build rows (client + SSG) and the
 * ADR-0186 D-3 declared-entry row.
 *
 * The shared plumbing this stage used when it was one file — the constants,
 * evidence bookkeeping, generic helpers and the installed-copy mutation
 * plumbing — lives in `stock-consumer-support.ts`: the A18-04 I3 style-delivery
 * row set runs over the SAME fresh app in the SAME pass, so that plumbing has
 * exactly one owner.
 */

import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import {
  APP_SOURCE_DIR,
  REPO_ROOT,
  clientChunkText,
  leafRow,
  listFiles,
  mutateInstalledPackage,
  must,
  readJson,
  record,
  recordRow,
  restoreInstalledPackage,
  runStockBuild,
  type StockApp,
} from './stock-consumer-support.ts';

/** Every framework/component dependency resolves inside the fresh app, never into the repo. */
export function assertInstallBoundary(app: StockApp): void {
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
export function assertNoHandWrittenAdapter(app: StockApp): void {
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

export function assertGreenBuild(app: StockApp): void {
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
export function assertDeclaredEntryRow(app: StockApp, backup: string): void {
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
