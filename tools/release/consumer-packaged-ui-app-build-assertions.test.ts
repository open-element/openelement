import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import {
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import { assertUiLabBuildArtifacts } from './consumer-packaged-ui-app-build-assertions.ts';

test('packed UI rejects unproven graph evidence before checking provider attribution', async () => {
  const starter = await mkdtemp(join(tmpdir(), 'oe-packed-ui-graph-'));
  const graph = join(starter, 'dist', 'client', BROWSER_ENTRY_GRAPH_ARTIFACT_FILE);
  try {
    await mkdir(dirname(graph), { recursive: true });
    await writeFile(
      graph,
      JSON.stringify({
        schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
        kind: BROWSER_ENTRY_GRAPH_KIND,
        status: 'complete',
        // Correct-looking provider rows cannot turn a partial graph into evidence.
        islands: ['open-button', 'open-code-block'].map((tag) => ({
          tag,
          moduleId: `node_modules/@openelement/ui/src/${tag}.generated.js`,
          chunkFile: `islands/${tag}.js`,
          activationChunkFile: `islands/${tag}.js`,
        })),
      }),
    );

    await expect(assertUiLabBuildArtifacts(starter, '', '')).rejects.toThrow(
      'Packed UI appliance browser graph is UNPROVEN (malformed-artifact)',
    );
  } finally {
    await rm(starter, { force: true, recursive: true });
  }
});
