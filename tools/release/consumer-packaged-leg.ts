/**
 * consumer-packaged-leg.ts — the complete packed-consumer qualification runner
 * of the packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * Resolves the tarballs, stages the scratch consumer outside the repository,
 * executes every verification cell, prints the per-cell support matrix and
 * throws when any cell failed.
 */

import { STARTER_DEV_SERVER_PNPM_OVERRIDES } from '../repo/starter-pnpm-config.ts';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { assertPackedAppBoundaries } from './consumer-packaged-graphs.ts';
import { BUILD_TIMEOUT_MS, TYPES_TIMEOUT_MS, runProcess } from './consumer-packaged-process.ts';
import { withServer } from './consumer-packaged-server.ts';
import {
  PACKED_APP_CELL_NAMES,
  cellKey,
  createPackedAppCellSession,
  type PackedAppOutcome,
} from './consumer-packaged-cells.ts';
import {
  runBrowserContinuationProbe,
  type PackedAppLegSpec,
} from './consumer-packaged-browser-phases.ts';
import { PW_DEV_WARMUP_SCRIPT, PW_PROBE_SCRIPT } from './consumer-packaged-probes.ts';
import { assertIncludes } from './consumer-packaged-server.ts';
import { combineFormOutcomes, devSession, serveSession } from './consumer-packaged-session.ts';
import {
  consumerPnpmOverridesYaml,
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

  const tmp = await mkdtemp(join(tmpdir(), `openelement-packaged-app-${leg}-`));
  const form422: { start?: PackedAppOutcome } = {};
  const form303: { start?: PackedAppOutcome } = {};
  try {
    await cells.cell('install', [], async () => {
      // An explicit package.json with file: deps keeps npm from walking
      // ancestor directories and from pruning the externals on re-install.
      // @hono/vite-dev-server is an optional peer of @openelement/router that
      // only the dev cell needs; npm does not auto-install optional peers, so
      // the dev-exercising consumer pins it explicitly (same contract the
      // create starter template declares).
      const dependencies: Record<string, string> = {
        vite: ROOT_DEV_PINS.vite,
        hono: '4.13.16',
        '@hono/vite-dev-server': '^0.25.3',
        ...spec.externals,
      };
      for (const tarball of tarballs) dependencies[tarball.name] = `file:${tarball.path}`;
      writeFileSync(
        join(tmp, 'pnpm-workspace.yaml'),
        consumerPnpmOverridesYaml(tarballs, STARTER_DEV_SERVER_PNPM_OVERRIDES),
      );
      writeFileSync(
        join(tmp, 'package.json'),
        formatJson({
          name: `openelement-packed-app-consumer-${leg}`,
          private: true,
          type: 'module',
          scripts: consumerScripts(),
          dependencies,
          overrides: { '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES },
          // Exact template pins: the generated Playwright probes resolve
          // @playwright/test through this devDependency (node_modules
          // resolution walks up from the probe file inside tmp), and the
          // `check` script needs tsc.
          devDependencies: {
            '@playwright/test': '1.59.1',
            typescript: ROOT_DEV_PINS.typescript,
          },
        }),
      );
      writeFileSync(join(tmp, 'tsconfig.json'), formatJson(consumerTsConfig(spec)));

      const install = await runProcess(
        'npm',
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        tmp,
        { timeoutMs: BUILD_TIMEOUT_MS },
      );
      if (!install.success) {
        throw new Error(`Packed package installation failed:\n${install.output}`);
      }

      // Hermeticity: npm lays the tarball contents into node_modules directly
      // (no repo node_modules scavenging), and the file: tarballs must be the
      // SINGLE @openelement/* copy — a nested registry copy under a dependent
      // would silently mix published code into the packed proof. The pnpm
      // lifecycle below re-resolves the tree (verify-deps-before-run); the
      // pnpm-workspace.yaml written above pins that resolution to the same
      // tarballs.
      for (const tarball of tarballs) {
        if (!existsSync(join(tmp, 'node_modules', ...tarball.name.split('/')))) {
          throw new Error(`npm install did not lay out ${tarball.name} into node_modules`);
        }
      }
      for (const host of ['@openelement/router']) {
        const nested = join(
          tmp,
          'node_modules',
          ...host.split('/'),
          'node_modules',
          '@openelement',
        );
        if (existsSync(nested)) {
          throw new Error(`Non-hermetic nested @openelement copy installed at ${nested}`);
        }
      }

      // Materialize the consumer app from the harness's source constants.
      writeFileSync(join(tmp, 'vite.config.ts'), spec.viteConfig);
      for (const [path, content] of Object.entries(spec.files)) {
        const target = join(tmp, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
      }
      writeFileSync(join(tmp, 'pw-continuation-probe.ts'), PW_PROBE_SCRIPT);
      writeFileSync(join(tmp, 'pw-dev-warmup-probe.ts'), PW_DEV_WARMUP_SCRIPT);
      return `${tarballs.length} tarballs + pinned externals installed hermetically`;
    });

    await cells.cell('types', ['install'], async () => {
      const check = await runProcess('pnpm', ['run', 'check'], tmp, {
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
      const build = await runProcess('pnpm', ['run', 'build'], tmp, {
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
      for (const extra of spec.prerenderedExtras) {
        if (!existsSync(join(tmp, extra))) {
          throw new Error(`Build emitted no expected prerendered artifact: ${extra}`);
        }
      }
      return 'dist/server/index.js + prerendered dist/index.html emitted';
    });

    await cells.cell('start', ['build'], async () => {
      const result = await serveSession(spec, tmp);
      form422['start'] = result.form422;
      form303['start'] = result.form303;
      if (!result.gets.ok) throw new Error(result.gets.detail);
      return `cli/start: ${result.gets.detail}`;
    });

    await cells.cell('form-422', ['build'], () =>
      Promise.resolve(combineFormOutcomes('form-422', form422.start)),
    );
    await cells.cell('form-303', ['build'], () =>
      Promise.resolve(combineFormOutcomes('form-303', form303.start)),
    );

    await cells.cell('browser-continuation', ['build'], async () => {
      let summary = '';
      await withServer(
        `packed-app-${leg} browser host`,
        'start',
        () => [],
        tmp,
        async (baseUrl) => {
          summary = await runBrowserContinuationProbe(tmp, baseUrl, leg);
        },
      );
      return summary || 'chromium+firefox+webkit: island activates in place without a full reload';
    });

    await cells.cell('boundary', ['install'], () =>
      Promise.resolve(assertPackedAppBoundaries(tmp)),
    );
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
