import { BuildEnvironment, createIdResolver, resolveConfig } from 'vite';
import { expect, test } from 'vitest';
import { normalizeViteAliases, sortAliasEntries } from '../src/vite/alias-utils.ts';

// #1067: `{ react: 'preact' }` — a bare package name is a module specifier,
// not a root-relative path; resolving it against root corrupted the mapping.
test('normalizeViteAliases passes bare package specifiers through untouched', () => {
  const fromRecord = normalizeViteAliases({ react: 'preact' }, '/repo') ?? [];
  expect(fromRecord.find((alias) => alias.find === 'react')?.replacement).toEqual('preact');

  const fromArray = normalizeViteAliases([{ find: 'react', replacement: 'preact' }], '/repo') ?? [];
  expect(fromArray.find((alias) => alias.find === 'react')?.replacement).toEqual('preact');
});

test('normalizeViteAliases still resolves relative replacements against root', () => {
  const aliases = normalizeViteAliases({ '@app': './src/app.ts' }, '/repo') ?? [];
  expect(aliases.find((alias) => alias.find === '@app')?.replacement).toEqual('/repo/src/app.ts');
});

test('normalizeViteAliases expands Element author and internal ABI subpaths', () => {
  const aliases =
    normalizeViteAliases(
      {
        '@openelement/element': './packages/element/src/index.ts',
      },
      '/repo',
    ) ?? [];

  expect(
    aliases.find((alias) => alias.find === '@openelement/element/jsx-runtime')?.replacement,
  ).toEqual('/repo/packages/element/src/jsx-runtime.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/jsx-dev-runtime')?.replacement,
  ).toEqual('/repo/packages/element/src/jsx-dev-runtime.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/internal/build-utils')
      ?.replacement,
  ).toEqual('/repo/packages/element/src/build-utils.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/internal/server')?.replacement,
  ).toEqual('/repo/packages/element/src/server.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/internal/document-services')
      ?.replacement,
  ).toEqual('/repo/packages/element/src/document-services.ts');
  expect(aliases.find((alias) => alias.find === '@openelement/element/vite')?.replacement).toEqual(
    '/repo/packages/element/src/vite.ts',
  );
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/package')?.replacement,
  ).toEqual('/repo/packages/element/src/package.ts');
  expect(aliases.some((alias) => String(alias.find).includes('@openelement/core'))).toEqual(false);
});

test('normalizeViteAliases keeps explicit retained subpath aliases authoritative', () => {
  const aliases =
    normalizeViteAliases(
      [
        { find: '@openelement/element', replacement: '/repo/packages/element/src/index.ts' },
        { find: '@openelement/element/jsx-runtime', replacement: '/custom/jsx-runtime.ts' },
      ],
      '/repo',
    ) ?? [];

  expect(
    aliases.filter((alias) => alias.find === '@openelement/element/jsx-runtime').length,
  ).toEqual(1);
  expect(
    aliases.find((alias) => alias.find === '@openelement/element/jsx-runtime')?.replacement,
  ).toEqual('/custom/jsx-runtime.ts');
});

// #733: the subpath table derives from generated-export-files.ts (itself
// generated from each workspace package manifest's "exports" field), so
// dropped export entries must not reappear here.
test('normalizeViteAliases drops subpaths removed from the package manifest exports', () => {
  const aliases =
    normalizeViteAliases(
      {
        '@openelement/router': './packages/router/src/index.ts',
        '@openelement/element': './packages/element/src/index.ts',
      },
      '/repo',
    ) ?? [];
  const finds = aliases.map((alias) => String(alias.find));

  // `@openelement/router/hono` (src/hono-adapter.ts) stays an exported
  // subpath for wrapping a plain WinterCG handler, so the table carries it.
  expect(finds.includes('@openelement/router/hono')).toEqual(true);
  // Retained public entries are expanded; the old ./router and ./router/client
  // aliases and element's ./authoring and ./logger aliases are gone.
  for (const retained of [
    '@openelement/router/client',
    '@openelement/router/middleware',
    '@openelement/router/lit',
    '@openelement/router/lit/hydrate',
    '@openelement/router/vite/http',
  ]) {
    expect(finds.includes(retained), retained).toEqual(true);
  }
  for (const removed of [
    '@openelement/router/router',
    '@openelement/router/router/client',
    '@openelement/element/authoring',
    '@openelement/element/logger',
  ]) {
    expect(finds.includes(removed), removed).toEqual(false);
  }
  // open-element-render/open-element-hydration are no longer exported.
  expect(finds.includes('@openelement/element/open-element-render')).toEqual(false);
  expect(finds.includes('@openelement/element/open-element-hydration')).toEqual(false);
});

test('normalizeViteAliases expands Router author and internal ABI subpaths', () => {
  const aliases =
    normalizeViteAliases(
      {
        '@openelement/router': './packages/router/src/index.ts',
      },
      '/repo',
    ) ?? [];

  for (const [subpath, target] of [
    ['client', 'src/router-client.ts'],
    ['http', 'src/http.ts'],
    ['middleware', 'src/middleware.ts'],
    ['lit', 'src/lit.ts'],
    ['lit/hydrate', 'src/lit-hydrate.ts'],
    ['vite', 'src/vite/index.ts'],
    ['vite/http', 'src/vite/http.ts'],
    ['hono', 'src/hono-adapter.ts'],
    ['internal/server-runtime', 'src/vite/internal/server-runtime/mod.ts'],
    ['internal/document', 'src/document.ts'],
    ['internal/nitro-mount', 'src/nitro-mount.ts'],
  ] as const) {
    expect(
      aliases.find((alias) => alias.find === `@openelement/router/${subpath}`)?.replacement,
      subpath,
    ).toEqual(`/repo/packages/router/${target}`);
  }
});

test('normalizeViteAliases preserves nested export subpaths', () => {
  const aliases =
    normalizeViteAliases(
      {
        '@openelement/router': './packages/router/src/index.ts',
      },
      '/repo',
    ) ?? [];

  expect(
    aliases.find((alias) => alias.find === '@openelement/router/internal/server-runtime')
      ?.replacement,
  ).toEqual('/repo/packages/router/src/vite/internal/server-runtime/mod.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/router/internal/document')?.replacement,
  ).toEqual('/repo/packages/router/src/document.ts');
  expect(
    aliases.find((alias) => alias.find === '@openelement/router/internal/nitro-mount')?.replacement,
  ).toEqual('/repo/packages/router/src/nitro-mount.ts');
});

// #709: the client build previously carried a second inline copy of this
// specificity sort; pin the shared implementation directly.
test('sortAliasEntries orders longer string finds first without mutating input', () => {
  const input = [
    { find: '@open', replacement: '/a' },
    { find: /^@open\//, replacement: '/b' },
    { find: '@openelement/element/jsx-runtime', replacement: '/c' },
    { find: '@openelement/element', replacement: '/d' },
  ];
  const sorted = sortAliasEntries(input);

  expect(sorted.map((alias) => alias.replacement)).toEqual(['/c', '/d', '/a', '/b']);
  expect(input[0].find).toEqual('@open');
});

// ADR-0160: the client build delegates matching to Vite. Exercise its alias
// pass alone so these mappings need no installed packages or fixture files.
test('Vite resolves normalized aliases by specificity and segment boundary', async () => {
  const alias = normalizeViteAliases(
    [
      { find: '@ui', replacement: '/repo/ui' },
      { find: '@ui/open-button', replacement: '/repo/button.tsx' },
      { find: /^@app\/(.*)$/, replacement: '/repo/src/$1.tsx' },
      { find: 'react', replacement: 'preact' },
      { find: 'virtual:x', replacement: '\0virtual:x' },
    ],
    '/repo',
  );
  const config = await resolveConfig({ configFile: false, resolve: { alias } }, 'build');
  const environment = new BuildEnvironment('client', config);
  const resolve = createIdResolver(config);
  const lookup = (id: string) => resolve(environment, id, undefined, true);

  expect(await lookup('@ui/open-button')).toBe('/repo/button.tsx');
  expect(await lookup('@ui')).toBe('/repo/ui');
  expect(await lookup('@ui/other')).toBe('/repo/ui/other');
  expect(await lookup('x@ui')).toBeUndefined();
  expect(await lookup('@ui-other')).toBeUndefined();
  expect(await lookup('@app/widgets/card')).toBe('/repo/src/widgets/card.tsx');
  expect(await lookup('other')).toBeUndefined();
  // Bare and virtual replacements pass through to Vite, never rooted as paths.
  expect(await lookup('react')).toBe('preact');
  expect(await lookup('virtual:x')).toBe('\0virtual:x');
});
