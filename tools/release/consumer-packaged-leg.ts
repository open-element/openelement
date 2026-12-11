/**
 * consumer-packaged-leg.ts — the complete packed-consumer qualification runner
 * of the packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * Resolves the tarballs, stages the scratch consumer outside the repository,
 * executes every verification cell, prints the per-cell support matrix and
 * throws when any cell failed.
 */

import { createHash } from 'node:crypto';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { ROOT_DEV_PINS, loadRootDevPin } from '../lib/root-dev-pins.ts';
import { assertPackedAppBoundaries } from './consumer-packaged-graphs.ts';
import {
  BUILD_TIMEOUT_MS,
  TYPES_TIMEOUT_MS,
  assertConsumerDoesNotResolveIntoRepository,
  assertInstalledDevServerOverrides,
  repoRoot,
  runProcess,
} from './consumer-packaged-process.ts';
import {
  PACKED_APP_CELL_NAMES,
  cellKey,
  createPackedAppCellSession,
} from './consumer-packaged-cells.ts';
import type { PackedAppLegSpec } from './consumer-packaged-browser-phases.ts';
import { PW_DEV_WARMUP_SCRIPT, PW_PROBE_SCRIPT } from './consumer-packaged-probes.ts';
import { assertIncludes } from './consumer-packaged-server.ts';
import {
  type SessionOutcome,
  devSession,
  requireStartOutcome,
  serveSession,
} from './consumer-packaged-session.ts';
import {
  consumerScripts,
  consumerTsConfig,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';

/**
 * Run the complete packed-consumer qualification for the packed app leg:
 * resolve the tarballs, stage the scratch consumer outside the repository,
 * execute every verification cell, print the per-cell support matrix, and
 * throw when any cell failed. The temp consumer is always removed.
 */
export async function qualifyPackedAppLeg(spec: PackedAppLegSpec): Promise<void> {
  const startedAt = Date.now();
  const leg = spec.renderer;
  const cells = createPackedAppCellSession(leg);
  const tarballs = await resolvePackedAppTarballs();
  console.log(
    `Packed app consumer qualification (${leg} renderer) for ${PACKAGE_VERSION} (#1339 §11), tarballs:`,
  );
  for (const tarball of tarballs) console.log(`  ${tarball.path}`);

  // Vite's watcher needs the long path when Windows TEMP uses an 8.3 alias (libuv #5010).
  const tmp = await mkdtemp(
    join(realpathSync.native(tmpdir()), `openelement-packaged-app-${leg}-`),
  );
  let start: SessionOutcome | undefined;
  try {
    await cells.cell('install', [], async () => {
      const pinnedTarballs = Object.fromEntries(
        tarballs.map(({ name, path }) => [name, `file:${path}`]),
      );
      writeFileSync(
        join(tmp, 'package.json'),
        formatJson({
          name: `openelement-packed-app-consumer-${leg}`,
          private: true,
          type: 'module',
          scripts: consumerScripts(),
          dependencies: {
            ...pinnedTarballs,
            vite: ROOT_DEV_PINS.vite,
            hono: '4.13.16',
            // npm does not auto-install the Router's optional dev peer.
            '@hono/vite-dev-server': '^0.25.3',
          },
          overrides: {
            ...pinnedTarballs,
            '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES,
          },
          devDependencies: {
            '@playwright/test': loadRootDevPin('@playwright/test'),
            typescript: ROOT_DEV_PINS.typescript,
          },
        }),
      );
      writeFileSync(join(tmp, 'tsconfig.json'), formatJson(consumerTsConfig()));

      const install = await runProcess(
        'npm',
        [
          'install',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--package-lock',
          '--lockfile-version=3',
        ],
        tmp,
        { timeoutMs: BUILD_TIMEOUT_MS },
      );
      if (!install.success) {
        throw new Error(`Packed package installation failed:\n${install.output}`);
      }

      const nodeModules = join(tmp, 'node_modules');
      await assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Packed native app', {
        requiredPackages: tarballs.map(({ name }) => name),
      });
      await assertInstalledDevServerOverrides(tmp);
      const lockPath = join(tmp, 'package-lock.json');
      let lock: {
        lockfileVersion?: unknown;
        packages?: Record<string, { version?: string; integrity?: string }>;
      } | null;
      try {
        lock = JSON.parse(readFileSync(lockPath, 'utf8'));
      } catch (cause) {
        throw new Error(`Packed native app could not read or parse ${lockPath}`, { cause });
      }
      if (
        lock?.lockfileVersion !== 3 ||
        typeof lock.packages !== 'object' ||
        lock.packages === null ||
        Array.isArray(lock.packages)
      ) {
        throw new Error(
          `Packed native app expected a version 3 npm lockfile with a packages map at ${lockPath}`,
        );
      }
      const lockedPaths = Object.keys(lock.packages);
      for (const { name, path } of tarballs) {
        const entry = `node_modules/${name}`;
        const installed = JSON.parse(
          readFileSync(join(nodeModules, name, 'package.json'), 'utf8'),
        ) as { name?: string; version?: string };
        const digest = createHash('sha512').update(readFileSync(path)).digest('base64');
        if (
          installed.name !== name ||
          installed.version !== PACKAGE_VERSION ||
          lock.packages[entry]?.version !== PACKAGE_VERSION ||
          lock.packages[entry]?.integrity !== `sha512-${digest}` ||
          lockedPaths.some((key) => key.endsWith(`/${entry}`))
        ) {
          throw new Error(`Packed native app did not install one exact candidate copy of ${name}`);
        }
      }

      // Copy only the authored application and Vite config; the scratch
      // consumer supplies its own package graph, scripts and typecheck config.
      const fixture = join(repoRoot, 'tests', 'fixtures', 'router-native-framework');
      await cp(join(fixture, 'app'), join(tmp, 'app'), { recursive: true });
      await cp(join(fixture, 'vite.config.ts'), join(tmp, 'vite.config.ts'));
      writeFileSync(join(tmp, 'pw-continuation-probe.ts'), PW_PROBE_SCRIPT);
      writeFileSync(join(tmp, 'pw-dev-warmup-probe.ts'), PW_DEV_WARMUP_SCRIPT);
      return `${tarballs.length} tarballs + pinned externals installed hermetically`;
    });

    await cells.cell('types', ['install'], async () => {
      const check = await runProcess('npm', ['run', 'check'], tmp, {
        timeoutMs: TYPES_TIMEOUT_MS,
      });
      if (!check.success) {
        throw new Error(`Packed consumer typecheck failed:\n${check.output}`);
      }
      return 'the consumer check script (tsc) green against the packed declarations';
    });

    // The dev cell mutates and restores consumer sources; it runs before the
    // build cell so a developer workflow order (install → dev → build) is
    // also the verified order, and so a failed restore fails the leg before
    // any build-derived cell could read a mutated tree.
    await cells.cell('dev', ['install'], async () => {
      return await devSession(spec, tmp);
    });

    await cells.cell('build', ['install'], async () => {
      const build = await runProcess('npm', ['run', 'build'], tmp, {
        timeoutMs: BUILD_TIMEOUT_MS,
      });
      if (!build.success) {
        throw new Error(`Packed app consumer SSG build failed:\n${build.output}`);
      }
      // A green exit alone is not enough: the request-time server entry and
      // the prerendered home page must actually exist (the app has dynamic
      // routes, so a build that skips the server bundle is a failure).
      const serverEntry = join(tmp, 'dist', 'server', 'index.js');
      if (!existsSync(serverEntry)) {
        throw new Error(`Build emitted no request-time server entry: ${serverEntry}`);
      }
      const indexHtmlPath = join(tmp, 'dist', 'index.html');
      if (!existsSync(indexHtmlPath)) {
        throw new Error(`Build emitted no prerendered page: ${indexHtmlPath}`);
      }
      const html = readFileSync(indexHtmlPath, 'utf8');
      for (const marker of spec.probes[0].markers) {
        assertIncludes(html, marker, 'prerendered dist/index.html');
      }
      return 'dist/server/index.js + prerendered dist/index.html emitted';
    });

    await cells.cell('start', ['build'], async () => {
      start = await serveSession(spec, tmp);
      return `cli/start: ${requireStartOutcome('GET probes', start.gets)}`;
    });

    await cells.cell('form-422', ['build'], () => requireStartOutcome('form-422', start?.form422));
    await cells.cell('form-303', ['build'], () => requireStartOutcome('form-303', start?.form303));
    await cells.cell('browser-continuation', ['build'], () =>
      requireStartOutcome('browser-continuation', start?.browser),
    );

    await cells.cell('boundary', ['install'], () => assertPackedAppBoundaries(tmp));
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }

  console.log(`\nSupport matrix (#1339 §11 packed-consumer proof, ${leg} renderer):`);
  for (const name of PACKED_APP_CELL_NAMES) {
    const outcome = cells.outcomes.get(cellKey(leg, name));
    const status = outcome?.ok ? 'PASS' : 'FAIL';
    const detail = outcome && !outcome.ok ? ` — ${outcome.detail.split('\n')[0]}` : '';
    console.log(`  ${status} ${leg} ${name}${detail}`);
  }
  console.log(`Total wall time: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);

  const failures = cells.failures();
  if (failures.length > 0) {
    throw new Error(
      `Packed app consumer qualification FAILED (${failures.length} cells): ` +
        failures.map(([key]) => key).join(', '),
    );
  }
  console.log(
    `\nPacked app consumer qualification passed for ${PACKAGE_VERSION}: ${leg} renderer green on all ${PACKED_APP_CELL_NAMES.length} cells.`,
  );
}
