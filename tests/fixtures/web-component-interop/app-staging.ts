/**
 * Temporary-app staging (ADR-0189 split of qualify.ts): copy the owned fixture
 * sources into the scraped app, alias every workspace package to its in-repo
 * source, run the app-local install and build it with the in-repo Router CLI.
 * No qualification assertion lives here.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRouterBuild } from '../../lib/qualify-harness/build-router.ts';
import { scaffoldApp } from '../../lib/qualify-harness/scaffold-app.ts';
import {
  applyWorkspaceAliases,
  installAppDependencies,
} from '../../lib/qualify-harness/workspace-alias.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const appProjectName = 'web-component-interop-corpus-app';

async function patchApp(appDir: string): Promise<void> {
  await applyWorkspaceAliases(appDir, {
    repoRoot,
    extraImports: {
      lit: 'npm:lit@3.3.3',
      '@microsoft/fast-element': 'npm:@microsoft/fast-element@3.0.2',
      '@ionic/core': 'npm:@ionic/core@8.8.18',
      // The app-local vite alias for @preact/signals-core needs its
      // node_modules entry to exist: the install below materializes it.
      '@preact/signals-core': 'npm:@preact/signals-core@^1.12.1',
    },
    externalViteAliases: ['@preact/signals-core'],
  });
  await installAppDependencies(appDir);
}

const FIXTURE_SOURCE_FILES = [
  'app/routes/index.tsx',
  'app/components/page-interop-home.tsx',
  'app/components/interop-fixture.tsx',
  'app/components/interop-generated-host.tsx',
  // M11 complete vertical: the real ssr:true generated shadow host island the
  // class page nests. The qualification build must carry the authored file so
  // the generated entry's static host import resolves in the REAL build.
  'app/components/interop-generated-ssr-card.tsx',
  // M09-2e / #1803: the declared sheet the shadow host's DSD template links.
  'app/components/interop-generated-ssr-card.css',
  'app/client/interop-client.ts',
] as const;

export async function prepareInteropApp(tmpRoot: string, root: URL | string): Promise<string> {
  const appDir = await scaffoldApp({
    workDir: tmpRoot,
    projectName: appProjectName,
    createCli: join(repoRoot, 'packages', 'create', 'src', 'cli.ts'),
    // --no-install: the scaffold's default install resolves `^<version>`
    // framework ranges against the registry, and the candidate version is
    // unpublished at gate time — that install is the release:check
    // ERR_PNPM_NO_MATCHING_VERSION trap (T3). applyWorkspaceAliases rewrites
    // those deps to workspace `link:` entries and installAppDependencies below
    // runs the real install against them.
    extraArgs: ['--no-install'],
    copySources: { fromRoot: root, files: FIXTURE_SOURCE_FILES },
  });
  await patchApp(appDir);
  await runRouterBuild(appDir);
  return appDir;
}

/**
 * Read the ROOT page's generated HTML (`dist/index.html`).
 *
 * The qualification's SSR assertions describe the fixture route `/`. A tree
 * walk that returns the first `index.html` it meets is order-dependent, and on
 * case-insensitive macOS volumes `dist/about/index.html` sorts before
 * `dist/index.html`. The canonical build output path is therefore read
 * directly, and a missing root page is a hard failure: silently asserting
 * against another route's page would turn the SSR contract into a false pass
 * or an unexplainable mismatch, so this never guesses.
 */
