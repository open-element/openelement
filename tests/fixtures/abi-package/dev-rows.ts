/**
 * The stock `oe dev` rows (ADR-0189 split of run-stock-consumer.ts): the dev
 * server serves the same page with the packaged component's SSR content, the
 * transformed island importing the DECLARED entry, an island update that
 * composes the package component, the scan-refresh pickup of a changed
 * installed manifest and the coded diagnostic on a broken one, plus the cold
 * dev-start fail-closed row.
 *
 * The fresh-app and installed-copy plumbing lives in `stock-consumer-support.ts`
 * (shared with the A18-04 I3 style-delivery row set); the dev server itself is
 * shared plumbing too, because I3's dev rows start one over the same app.
 */

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { parseTypeScript } from '../../../tools/lib/typescript-ast.ts';
import {
  failures,
  freePort,
  httpGet,
  leafRow,
  must,
  mutateInstalledPackage,
  record,
  recordRow,
  restoreInstalledPackage,
  setIslandLabel,
  startDevServer,
  waitFor,
  type StockApp,
} from './stock-consumer-support.ts';

// ─── dev server ────────────────────────────────────────────────────────────

/** The dev server's transformed island module: what the browser/SSR actually gets. */
async function devIslandModule(baseUrl: string): Promise<string> {
  const answer = await httpGet(`${baseUrl}/islands/stock-card.tsx`);
  return answer.status === 200 ? answer.body : '';
}

/** Check the actual compiler output before Vite rewrites browser import URLs. */
function assertDevChildImport(captureDir: string): void {
  const file = join(captureDir, 'island.js');
  must(existsSync(file), 'the stock dev pipeline did not transform stock-card for the client');
  const imports = parseTypeScript(readFileSync(file, 'utf8'))
    .statements.filter(ts.isImportDeclaration)
    .filter(
      ({ moduleSpecifier }) =>
        ts.isStringLiteral(moduleSpecifier) && moduleSpecifier.text === '@acme/leaf-kit/leaf',
    );
  must(
    imports.length === 1,
    `stock-card must emit one static Leaf import, found ${imports.length}`,
  );
  const clause = imports[0].importClause;
  const bindings = clause?.namedBindings;
  must(
    clause !== undefined &&
      !clause.isTypeOnly &&
      bindings !== undefined &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length === 1 &&
      !bindings.elements[0].isTypeOnly &&
      bindings.elements[0].propertyName?.text === '__oe_component_Leaf' &&
      /^__oe_extComponent\d+$/.test(bindings.elements[0].name.text),
    'stock-card must import the declared Leaf component entry',
  );
  record('dev: stock-card emits one static Leaf import', imports[0].getText());
}

async function assertDevLeafUnchanged(
  baseUrl: string,
  captureDir: string,
  pristine: string,
): Promise<void> {
  const response = await httpGet(`${baseUrl}/node_modules/@acme/leaf-kit/dist/leaf.js`);
  must(
    response.status === 200,
    'the dev server must serve the installed Leaf client module',
    () => `the installed Leaf client module returned HTTP ${response.status}`,
  );
  const file = join(captureDir, 'leaf.js');
  must(existsSync(file), 'the stock dev pipeline did not load the installed Leaf client module');
  must(
    readFileSync(file, 'utf8').trim() === pristine.trim(),
    'the stock dev pipeline recompiled or rewrote the installed Leaf module',
  );
  record(
    'dev: installed Leaf JS passes through unchanged',
    'captured source equals installed dist/leaf.js',
  );
}

export async function runDevRows(
  app: StockApp,
  backup: string,
): Promise<{ readonly port: number }> {
  // Reset the full package before Vite can open files inside it.
  restoreInstalledPackage(app, backup);
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const pristine = readFileSync(app.leafModuleFile, 'utf8');
  const captureDir = mkdtempSync(join(app.root, '../client-transform-'));
  const server = startDevServer(app.root, port, { ...process.env, OE_ABI_CAPTURE_DIR: captureDir });
  try {
    await waitFor(
      'the dev server to answer /',
      async () => (await httpGet(`${baseUrl}/`)).status === 200,
      90_000,
    );
    const page = await httpGet(`${baseUrl}/`);
    must(
      page.status === 200,
      'the dev server must serve the index',
      () => `the dev server answered / with ${page.status}`,
    );
    for (const expected of ['<p class="leaf">', 'hello', '<div class="card">']) {
      must(
        page.body.includes(expected),
        `the dev page misses the packaged component content ${JSON.stringify(expected)}`,
      );
    }
    record(
      'dev: stock server renders the packaged component',
      'HTTP 200 and expected packaged component markup and props',
    );

    const islandModule = await devIslandModule(baseUrl);
    must(
      /\b__oe_component_Leaf\b/.test(islandModule),
      'the served client island does not carry the declared packaged entry',
      () => islandModule.slice(0, 800),
    );
    assertDevChildImport(captureDir);
    await assertDevLeafUnchanged(baseUrl, captureDir, pristine);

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
      async () => {
        const module = await devIslandModule(baseUrl);
        return (
          module.includes('updated-dev-2') &&
          /\b__oe_component_Leaf_v2\b/.test(module) &&
          !/\b__oe_component_Leaf\b/.test(module)
        );
      },
      60_000,
    );
    record(
      'dev: changed manifest is picked up on the scan-refresh path',
      'the re-served island module imports the newly declared entry',
    );

    // Broken-manifest row: the refresh reports the coded diagnostic (fail
    // closed through the dev recovery channel rather than silently accepting
    // the unvalidated package).
    // The live server can be optimizing other package entries. Restore only
    // the two files changed by the previous row, atomically at their paths.
    for (const file of [app.leafModuleFile, app.leafManifestFile]) {
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        copyFileSync(join(backup, relative(app.leafKitRoot, file)), temporary);
        renameSync(temporary, file);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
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
  } catch (error) {
    console.error(`Stock dev output:\n${server.output().slice(-8000)}`);
    throw error;
  } finally {
    await server.stop();
    rmSync(captureDir, { recursive: true, force: true });
    restoreInstalledPackage(app, backup);
  }
}

/** A COLD dev start against a broken installed package must fail closed. */
export async function assertDevColdStartRow(app: StockApp, backup: string): Promise<void> {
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
    const port = await freePort();
    const result = spawnSync(
      process.execPath,
      [
        join(app.root, 'node_modules/@openelement/router/src/cli/dev.js'),
        '--port',
        String(port),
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
