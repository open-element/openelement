import { rmdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'pathe';
import { BROWSER_ENTRY_GRAPH_ARTIFACT_FILE } from './browser-entry-graph-artifact.ts';
import { resolveBuildOutputPath } from './build-output-path.ts';

export const VITE_CLIENT_MANIFEST = '.vite/manifest.json';

/** A skipped client build has no private graph or manifest for readers to consume. */
export function invalidateClientReports(outputDir: string): void {
  const clientDir = resolveBuildOutputPath(outputDir, 'client', 'directory');
  resolveBuildOutputPath(outputDir, 'client/.vite', 'directory');
  // Removing a symlink at either report path never follows its target.
  for (const file of [VITE_CLIENT_MANIFEST, BROWSER_ENTRY_GRAPH_ARTIFACT_FILE]) {
    rmSync(join(clientDir, file), { force: true });
  }
}

/** Drop exact outputs from the placeholder build and only empty directories. */
export function discardClientBuildFiles(
  outputDir: string,
  files: readonly string[],
  keepStyles: boolean,
): void {
  const directories = new Set<string>();
  for (const file of files) {
    const path = `client/${file}`;
    rmSync(resolveBuildOutputPath(outputDir, path), { force: true });
    if (dirname(path) !== 'client') directories.add(dirname(path));
  }
  if (!keepStyles) {
    invalidateClientReports(outputDir);
    directories.add('client/.vite');
    directories.add('client');
  }
  for (const directory of directories) {
    const dir = resolveBuildOutputPath(outputDir, directory, 'directory');
    try {
      rmdirSync(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY') throw error;
    }
  }
}
