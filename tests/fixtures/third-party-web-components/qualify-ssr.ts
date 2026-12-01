/**
 * Third-party Web Components qualification — app scaffold and SSR verification.
 *
 * Extracted from `qualify.ts` (1382 lines) by the Alpha18 size pass: the
 * fresh-app scaffold/build step and the SSR-form assertions. The scaffold and
 * its source-file list are unchanged.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runStep } from '../../lib/qualify-harness/command-run.ts';
import { runRouterBuild } from '../../lib/qualify-harness/build-router.ts';
import { scaffoldApp } from '../../lib/qualify-harness/scaffold-app.ts';
import {
  applyWorkspaceAliases,
  installAppDependencies,
} from '../../lib/qualify-harness/workspace-alias.ts';
import { PROJECT_NAME, fixtureDir, repoRoot, THIRD_PARTY_IMPORTS } from './qualify-corpus.ts';

export async function verifySsrHtml(appDir: string): Promise<void> {
  const html = await readFile(join(appDir, 'dist', 'third-party-wc', 'index.html'), 'utf8');
  // SSR form: foreign tags remain opaque hosts; three slot-first Lit probes
  // have server-born children, while the other labels are attached by the
  // fixture after activation. The legacy data-eid marker is not emitted.
  for (const expected of [
    '<wc-fixture',
    '<wc-lit-counter',
    '<sl-button',
    '<sl-switch',
    '<sl-dialog',
    '<md-filled-button',
    '<md-outlined-text-field',
    '<md-switch',
    '<wc-native-badge',
    '<wc-fast-counter',
    '<ion-button',
    'label="Lit counter"',
    'variant="primary"',
    'label="Shoelace Dialog"',
    'value="interop"',
  ]) {
    if (!html.includes(expected)) {
      throw new Error(`SSR output missing ${expected}`);
    }
  }
}

export const FIXTURE_SOURCE_FILES = [
  'app/routes/third-party-wc.tsx',
  'app/components/page-third-party-wc.tsx',
  'app/components/wc-page.css',
  'app/islands/wc-fixture.tsx',
  'app/islands/wc-fixture.css',
  'app/islands/wc-open-child.tsx',
  'app/client/wc-client.ts',
  // The late-host corpus: each of these islands has no host in the SSR markup,
  // and each wc-*-host that creates one lives in wc-late-hosts.ts.
  'app/islands/wc-open-fast.tsx',
  'app/islands/wc-open-native.tsx',
  'app/islands/wc-open-stencil.tsx',
  'app/islands/wc-open-light.tsx',
  'app/islands/wc-open-nested.tsx',
  'app/islands/wc-open-closed.tsx',
  'app/islands/wc-unused-late.tsx',
  'app/client/wc-late-hosts.ts',
  // A3: the Stencil source and its build config, compiled in the temp app.
  'app/stencil/wc-stencil-host.tsx',
  'app/stencil/tsconfig.json',
  'stencil.config.ts',
] as const;

/**
 * Create a temp app from packages/create, patch it to consume the third-party
 * WC fixture, copy the fixture sources in, and build it. Returns the app dir.
 */
export async function prepareFixtureApp(tmpRoot: string): Promise<string> {
  const appDir = await scaffoldApp({
    workDir: tmpRoot,
    projectName: PROJECT_NAME,
    createCli: join(repoRoot, 'packages', 'create', 'src', 'cli.ts'),
    // --no-install: the scaffold's default install resolves `^<version>`
    // framework ranges against the registry, and the candidate version is
    // unpublished at gate time — that install is the release:check
    // ERR_PNPM_NO_MATCHING_VERSION trap (T3). applyWorkspaceAliases rewrites
    // those deps to workspace `link:` entries and installAppDependencies below
    // runs the real install against them.
    extraArgs: ['--no-install'],
    copySources: { fromRoot: fixtureDir, files: FIXTURE_SOURCE_FILES },
  });
  await applyWorkspaceAliases(appDir, {
    repoRoot,
    extraImports: THIRD_PARTY_IMPORTS,
    // This fixture pins island activation to the load strategy: the slot-first
    // probes capture pre-upgrade DOM only when hydration does not race them.
    transformViteConfig: (text) =>
      text.replace(
        "packageIslands: ['@acme/components'],",
        "packageIslands: ['@acme/components'],\n    island: { upgradeStrategy: 'load' },",
      ),
  });
  // The install materializes the scaffolded app's npm dependencies up front
  // (same mechanism as the web-component-interop qualify harness), so
  // vite.config.ts resolves when the build loads it.
  await installAppDependencies(appDir);
  // A3: compile the fixture's own Stencil host before the router build, which
  // imports its dist-custom-elements output. A nonzero exit fails the fixture
  // loudly — there is no silent fallback to "no Stencil host".
  await runStep(
    join(appDir, 'node_modules', '.bin', 'stencil'),
    ['build', '--config', 'stencil.config.ts'],
    { cwd: appDir },
  );
  await runRouterBuild(appDir);
  return appDir;
}
