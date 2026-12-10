import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  formatPnpmOverrides,
  readStarterPnpmOverrides,
  STARTER_DEV_SERVER_PNPM_OVERRIDES,
} from '../repo/starter-pnpm-config.ts';
import {
  readPackedStarterManifest,
  stagePackedStarterDependencies,
} from './consumer-packaged-starter-setup.ts';

test.each([
  { label: 'starter', appliance: false },
  { label: 'UI appliance', appliance: true },
])(
  'packed $label rewires its dependencies and keeps the shipped overrides',
  async ({ appliance }) => {
    const rootManifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { devDependencies: Record<string, string> };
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
        { tmp, starter, scaffoldHost: join(tmp, 'scaffold-host'), npmEnv: {}, tarballFor },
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
        devDependencies: {
          ...manifest.devDependencies,
          '@playwright/test': rootManifest.devDependencies['@playwright/test'],
        },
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
