import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workspacePaths, readPackages } from '../../../tools/lib/package-graph.ts';
import { runCommand } from '../../../tools/lib/node-command.ts';
import { readJson } from './json-file.ts';
import { routerBuildScript } from './build-router.ts';

export interface ApplyWorkspaceAliasesOptions {
  repoRoot: string;
  /**
   * Extra dependency pins merged into the app manifest as plain package.json
   * ranges (`'lit': '3.3.3'`), consumed verbatim — no import-map shapes here.
   */
  extraImports?: Record<string, string>;
  /**
   * Specifiers resolved from the app's own node_modules and therefore aliased
   * as app-local paths in vite.config.ts (each must appear in dependencies).
   */
  externalViteAliases?: readonly string[];
  /** Final text transform applied to vite.config.ts after the alias injection. */
  transformViteConfig?: (text: string) => string;
}

/**
 * Patch the scaffolded app's package.json and vite config so the temporary
 * app builds against workspace SOURCE artifacts on the node host.
 */
export async function applyWorkspaceAliases(
  appDir: string,
  options: ApplyWorkspaceAliasesOptions,
): Promise<void> {
  const manifestPath = join(appDir, 'package.json');
  const manifest = await readJson<{
    dependencies: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts: Record<string, string>;
  }>(manifestPath);
  const dependencies = (manifest.dependencies ??= {});
  // Workspace SOURCE contract: the vite alias block below points every
  // @openelement/* import at the package's source exports, so the manifest
  // entries only need to link the package directory — no registry fetch of a
  // second copy that could shadow the source mapping.
  const packages = await readPackages(join(options.repoRoot, 'packages'));
  for (const pkg of packages) dependencies[pkg.name] = 'link:' + pkg.dir;
  // Fixture-specific pins (extraImports) install the third-party sources the
  // fixture's own islands import (and anything an externalViteAliases entry
  // points at); the workspace build source (Router CLI/vite plugin, element
  // signal engine) resolves its imports from the repository's node_modules
  // relative to the source files the aliases point at. Values are plain
  // package.json ranges, applied verbatim.
  Object.assign(dependencies, options.extraImports ?? {});
  manifest.scripts.build = routerBuildScript(options.repoRoot);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const viteConfigPath = join(appDir, 'vite.config.ts');
  let viteText = await readFile(viteConfigPath, 'utf8');
  if (!viteText.includes('resolve:')) {
    const aliases = [
      ...Object.entries(workspacePaths(packages))
        .sort(([a], [b]) => b.length - a.length)
        .map(([specifier, [sourcePath]]) => {
          // Vite reads the replacement as a path: keep it slash-separated so a
          // Windows checkout cannot split the alias across separators.
          const replacement = sourcePath!.replaceAll('\\', '/');
          return `{ find: ${JSON.stringify(specifier)}, replacement: ${JSON.stringify(
            replacement,
          )} }`;
        }),
      ...(options.externalViteAliases ?? []).map(
        (find) =>
          `{ find: ${JSON.stringify(find)}, replacement: ${JSON.stringify(
            join(appDir, 'node_modules', ...find.split('/')),
          )} }`,
      ),
    ].join(',\n      ');
    viteText = viteText.replace(
      'export default defineConfig({',
      `export default defineConfig({\n  resolve: {\n    alias: [\n      ${aliases}\n    ],\n  },`,
    );
  }
  if (options.transformViteConfig) viteText = options.transformViteConfig(viteText);
  await writeFile(viteConfigPath, viteText);
}

// This fresh scaffold has fixture-specific links. Isolate its installation
// from the checkout and fail if the scaffold already supplied a workspace.
export async function installAppDependencies(appDir: string): Promise<void> {
  await writeFile(join(appDir, 'pnpm-workspace.yaml'), 'packages: []\n', { flag: 'wx' });
  await runCommand('pnpm', ['install', '--no-frozen-lockfile'], { stdin: 'null', cwd: appDir });
}
