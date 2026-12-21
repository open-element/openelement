import { expect, test } from 'vitest';
import {
  checkBundlerImports,
  checkLockfileVite,
  checkManifest,
  VITE_DEV_PIN,
} from './deps-vite-check.ts';

const template = 'packages/create/templates/package.json.tmpl';
const peer = {
  peerDependencies: { vite: '>=8.1.7' },
  peerDependenciesMeta: { vite: { optional: true } },
};

test('Router and Compiler share the optional Vite minimum', () => {
  for (const name of ['router', 'compiler']) {
    const path = `packages/${name}/package.json`;
    const manifest = { ...peer, dependencies: { vite: VITE_DEV_PIN } };
    expect(checkManifest(path, manifest)).toEqual([]);
    expect(checkManifest(path, { ...manifest, peerDependencies: { vite: '>=8.0.0' } })).not.toEqual(
      [],
    );
    expect(checkManifest(path, { ...manifest, peerDependenciesMeta: {} })).not.toEqual([]);
    expect(checkManifest(path, { ...manifest, peerDependencies: {} })).not.toEqual([]);
  }
});

test('Router and Starter must carry the exact development pin in their own slots', () => {
  expect(checkManifest(template, { devDependencies: { vite: VITE_DEV_PIN } })).toEqual([]);
  for (const vite of ['^' + VITE_DEV_PIN, '8.0.16', '${v.vite}', 'catalog:']) {
    expect(checkManifest(template, { devDependencies: { vite } })).not.toEqual([]);
    expect(
      checkManifest('packages/router/package.json', { ...peer, dependencies: { vite } }),
    ).not.toEqual([]);
  }
  expect(checkManifest(template, { dependencies: { vite: VITE_DEV_PIN } })).not.toEqual([]);
});

test('the development range cannot admit an earlier patch', () => {
  expect(checkManifest('app/package.json', { devDependencies: { vite: '^8.1.6' } })).toHaveLength(
    1,
  );
  expect(checkManifest('app/package.json', { devDependencies: { vite: '^8.1.7' } })).toEqual([]);
});

test('inspect both dependency slots and reject aliases of retired packages', () => {
  expect(
    checkManifest('app/package.json', {
      dependencies: {
        vite: '^7.1.4',
        'rolldown-vite': '1.0.0',
        plugin: 'npm:@openelement/adapter-vite@1.0.0',
        terser: 'npm:@rollup/plugin-terser@1.0.0',
      },
      devDependencies: { vite: VITE_DEV_PIN },
    }),
  ).toHaveLength(4);
});

test('read actual resolved Vite versions without counting peer snapshots', () => {
  const lock = `---\npackages: { pnpm@12.8.1: {} }\n---\npackages:\n  vite@${VITE_DEV_PIN}: {}\n  '@vendor/vite@7.0.0': {}\n`;
  expect(checkLockfileVite(lock + `snapshots:\n  vite@${VITE_DEV_PIN}(yaml@2.0.0): {}\n`)).toEqual(
    [],
  );
  expect(checkLockfileVite(lock + "  'vite@8.1.6': {}\n")).toHaveLength(1);
  expect(checkLockfileVite('packages: {}')).toHaveLength(1);
  expect(checkLockfileVite('packages:\n  vite@7.0.0: {}')).toHaveLength(1);
});

test('reject direct and npm-prefixed second bundler imports', () => {
  for (const source of ['npm:esbuild', 'esbuild', 'rollup', 'rolldown-vite/client']) {
    expect(
      checkBundlerImports([{ path: 'tools/lib/x.ts', text: `import { build } from '${source}';` }]),
    ).toHaveLength(1);
  }
  expect(
    checkBundlerImports([{ path: 'plugin.ts', text: "import { build } from 'vite';" }]),
  ).toEqual([]);
});
