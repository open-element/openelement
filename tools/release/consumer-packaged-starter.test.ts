import {
  readPackedStarterManifest,
  stagePackedStarterDependencies,
} from './consumer-packaged-starter-setup.ts';
import {
  formatPnpmOverrides,
  readStarterPnpmOverrides,
  STARTER_DEV_SERVER_PNPM_OVERRIDES,
} from './starter-pnpm-config.ts';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { assertUiLabBuildArtifacts } from './consumer-packaged-ui-app-build-assertions.ts';
import {
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';

test.each([
  { label: 'starter', appliance: false },
  { label: 'UI appliance', appliance: true },
])(
  'packed $label rewires its dependencies and keeps the shipped overrides',
  async ({ appliance }) => {
    const tmp = await mkdtemp(join(tmpdir(), 'packed-starter-manifest-'));
    try {
      const starter = join(tmp, 'starter');
      const tarballFor = (name: string) =>
        join(tmp, 'framework packs~1', `${name.split('/')[1]}.tgz`);
      const manifest = {
        dependencies: { '@openelement/router': '^1.0.0', '@openelement/element': '^1.0.0' },
        devDependencies: { vite: '8.1.5' },
        scripts: { dev: 'oe dev' },
      };
      const withWidget = {
        ...manifest.dependencies,
        '@acme/utility-widget': 'file:../widget packs~1/widget.tgz',
      };
      await mkdir(starter);
      await writeFile(
        join(starter, 'pnpm-workspace.yaml'),
        formatPnpmOverrides(STARTER_DEV_SERVER_PNPM_OVERRIDES),
      );

      await stagePackedStarterDependencies(
        { starter, tarballFor },
        { ...manifest, dependencies: appliance ? withWidget : { ...manifest.dependencies } },
        appliance ? ['@openelement/ui'] : [],
      );

      expect(await readPackedStarterManifest(starter)).toEqual({
        dependencies: {
          '@openelement/router': pathToFileURL(tarballFor('@openelement/router')).href,
          '@openelement/element': pathToFileURL(tarballFor('@openelement/element')).href,
          ...(appliance && {
            '@openelement/ui': pathToFileURL(tarballFor('@openelement/ui')).href,
            '@acme/utility-widget': withWidget['@acme/utility-widget'],
          }),
        },
        devDependencies: manifest.devDependencies,
        scripts: manifest.scripts,
      });
      expect(await readStarterPnpmOverrides(starter, 'Packed starter')).toEqual({
        ...STARTER_DEV_SERVER_PNPM_OVERRIDES,
        '@openelement/router': `file:${tarballFor('@openelement/router')}`,
        '@openelement/element': `file:${tarballFor('@openelement/element')}`,
        '@openelement/protocol': `file:${tarballFor('@openelement/protocol')}`,
        '@openelement/compiler': `file:${tarballFor('@openelement/compiler')}`,
        ...(appliance && { '@openelement/ui': `file:${tarballFor('@openelement/ui')}` }),
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  },
);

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
