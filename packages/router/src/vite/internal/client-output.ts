import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join, normalize } from 'pathe';
import { BROWSER_ENTRY_GRAPH_ARTIFACT_FILE } from './browser-entry-graph-artifact.ts';

export const VITE_CLIENT_MANIFEST = '.vite/manifest.json';

/** A skipped client build has no private graph or manifest for readers to consume. */
export function invalidateClientReports(outputDir: string): void {
  const clientDir = join(outputDir, 'client');
  if (!existsSync(join(clientDir, '.vite'))) return;
  const canonicalClientDir = join(normalize(realpathSync(outputDir)), 'client');
  const privateDir = join(canonicalClientDir, '.vite');
  if (normalize(realpathSync(privateDir)) !== privateDir) {
    throw new Error(`Expected a canonical client report directory at ${privateDir}`);
  }
  // Removing a symlink at either report path never follows its target.
  for (const file of [VITE_CLIENT_MANIFEST, BROWSER_ENTRY_GRAPH_ARTIFACT_FILE]) {
    rmSync(join(canonicalClientDir, file), { force: true });
  }
}
