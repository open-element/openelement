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
import { copyFileSync, renameSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  errorMessage,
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

export async function runDevRows(
  app: StockApp,
  backup: string,
): Promise<{ readonly port: number }> {
  // Reset the full package before Vite can open files inside it.
  restoreInstalledPackage(app, backup);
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
      `${page.body.length} bytes of SSR HTML through the stock dev pipeline`,
    );

    const islandModule = await devIslandModule(baseUrl);
    must(
      /\b__oe_component_Leaf\b/.test(islandModule),
      'the dev-transformed island does not import the declared packaged entry',
      () => islandModule.slice(0, 800),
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
    throw new Error(`${errorMessage(error)}\nStock dev output:\n${server.output().slice(-8000)}`, {
      cause: error,
    });
  } finally {
    await server.stop();
    restoreInstalledPackage(app, backup);
  }
}

/** A COLD dev start against a broken installed package must fail closed. */
export function assertDevColdStartRow(app: StockApp, backup: string): void {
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
