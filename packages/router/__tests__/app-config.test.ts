/**
 * @openelement/router — `openElement({ ... })` option and convention resolution.
 *
 * Covers the acceptance-critical behaviors:
 *   1. no options -> every option comes from a convention (tokens.css /
 *      layout.tsx / package.json name);
 *   2. every framework option is accepted directly in `openElement({ ... })`;
 *   3. unknown keys / wrong types -> hard error naming the accepted surface.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { join } from 'node:path';
import { OpenElementError } from '@openelement/element';

import { resolveStylePlan } from '../src/vite/internal/style-plan.ts';
import { serializeHeadExtras } from '../src/vite/head-injection.ts';
import { assertNoRenamedInlineKeys, resolveAppConfig } from '../src/vite/app-config.ts';
import { assertValidOpenElementOptions } from '../src/internal/config-validation.ts';
import {
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_OPTION_KEYS,
  resolveDirs,
  tagNameFromModule,
} from '../src/config.ts';

interface TempApp {
  root: string;
  write(relativePath: string, content: string): void;
}

async function withApp(
  fn: (app: TempApp) => void | Promise<void>,
  layout: (app: TempApp) => void | Promise<void> = () => {},
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'oe-app-config-'));
  const app: TempApp = {
    root,
    write(relativePath, content) {
      const path = join(root, relativePath);
      const dir = path.slice(0, path.lastIndexOf('/'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, content);
    },
  };
  try {
    await layout(app);
    await fn(app);
  } finally {
    await rm(root, { recursive: true });
  }
}

function errorCodeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(
      error instanceof OpenElementError,
      `expected OpenElementError, got ${error}`,
    ).toBeTruthy();
    return error.code;
  }
  throw new Error('expected a throw');
}

test('options: accepted key set is the documented surface', () => {
  expect([...OPEN_ELEMENT_OPTION_KEYS]).toEqual([
    'renderer',
    'dirs',
    'routesDir',
    'islandsDir',
    'componentsDir',
    'layout',
    'layouts',
    'packageIslands',
    'head',
    'styles',
    'i18n',
    'viewTransition',
    'tailwind',
    'speculation',
    'build',
    'middleware',
    'csrf',
    'ssg',
    'adapters',
    'criticalAssets',
    'island',
    'ssr',
    'budgets',
    'ledger',
    'html',
  ]);
  expect(OPEN_ELEMENT_OPTION_KEYS.includes('inject')).toBeFalsy();
});

test('options: no inline options resolves every convention', async () => {
  await withApp((app) => {
    app.write(
      'package.json',
      JSON.stringify({ name: 'convention-app', private: true, type: 'module' }),
    );
    app.write('app/styles/tokens.css', ':root { --brand: #8262db; }\n');
    app.write('app/layout.tsx', 'export default class Shell {}\n');

    const resolved = resolveAppConfig({ root: app.root });
    expect(resolved.options.layout).toEqual({
      tagName: 'app-layout',
      import: './app/layout.tsx',
      props: {},
    });
    expect(resolved.options.html).toEqual({ title: 'convention-app' });
    expect(resolved.headAssets.headFragments).toEqual([
      '<style>\n:root { --brand: #8262db; }\n</style>',
    ]);
    expect(resolved.conventions.map((use) => `${use.path}:${use.provides}`)).toEqual([
      'app/layout.tsx:layout',
      'app/styles/tokens.css:tokens',
      'package.json:title',
    ]);
  });
});

test('options: a convention app without layout still resolves (deletable)', async () => {
  await withApp((app) => {
    app.write('package.json', JSON.stringify({ name: 'no-shell' }));
    const resolved = resolveAppConfig({ root: app.root });
    expect(resolved.options.layout).toEqual(undefined);
    expect(resolved.conventions.some((use) => use.provides === 'layout')).toEqual(false);
  });
});

test('options: empty options object keeps the conventions (starter default)', async () => {
  await withApp((app) => {
    app.write('package.json', JSON.stringify({ name: 'empty-options' }));
    app.write('app/layout.tsx', 'export default class Shell {}\n');
    const resolved = resolveAppConfig({ root: app.root, options: {} });
    expect(resolved.options.layout).toEqual({
      tagName: 'app-layout',
      import: './app/layout.tsx',
      props: {},
    });
    expect(resolved.options.html).toEqual({ title: 'empty-options' });
  });
});

test('options: unknown top-level and nested keys fail closed', () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ routez: { dir: 'app/routes' } }, 'routez'],
    [{ inject: { headFragments: ['<meta name="x" content="1">'] } }, 'inject'],
    [{ dirs: { routez: 'app/routes' } }, 'routez'],
    [{ head: { titel: 'typo' } }, 'titel'],
    [{ head: { scripts: [{ src: '/x.js', type: 'module' }] } }, 'type'],
    [{ layout: { import: './x.tsx', props: {}, shell: 'x-y' } }, 'shell'],
    [{ styles: { token: 'x.css' } }, 'token'],
    [{ tailwind: { config: 'wrong.ts' } }, 'config'],
    [{ i18n: { locale: ['en'] } }, 'locale'],
    [{ build: { manifestBudgets: {} } }, 'manifestBudgets'],
    [{ middleware: { corsOrigins: ['https://a'] } }, 'corsOrigins'],
  ];
  for (const [value, key] of cases) {
    let message = '';
    try {
      resolveAppConfig({ root: process.cwd(), options: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message.includes(`Unknown`), `unknown key "${key}" must throw: ${message}`).toBeTruthy();
    expect(message.includes(key), `message must name the rejected key: ${message}`).toBeTruthy();
    expect(
      message.includes('Accepted keys'),
      `message must list the accepted keys: ${message}`,
    ).toBeTruthy();
  }
});

test('options: a renamed inline key fails closed and names its replacement', () => {
  // Both old spellings reached the inline face once. Accepting either would
  // silently drop the head or the layout: the convention was renamed to
  // `layout` (or an app/layout.tsx module) and head is the one spelling.
  assertThrowsIncludes(
    () => assertNoRenamedInlineKeys({ html: { title: 'x' } }),
    OpenElementError,
    'openElement({ html: … }) was renamed',
    'the old inline head key must fail closed',
  );
  assertThrowsIncludes(
    () => assertNoRenamedInlineKeys({ appShell: { tagName: 'x-layout' } }),
    OpenElementError,
    'openElement({ appShell: … }) was renamed',
    'the retired app-shell key must fail closed instead of dropping the layout',
  );

  // The current spellings (and an absent inline object) pass untouched.
  assertNoRenamedInlineKeys({ head: { title: 'x' }, layout: false });
  assertNoRenamedInlineKeys(undefined);
});

test('options: the retired lit renderer fails with an explicit migration error', () => {
  assertThrowsIncludes(
    () =>
      resolveAppConfig({
        root: process.cwd(),
        // @ts-expect-error Retired values still need a migration diagnostic for JavaScript callers.
        options: { renderer: 'lit' },
      }),
    OpenElementError,
    'retired',
  );
});

test('options preserve explicit style switches through provider selection', async () => {
  await withApp(({ root }) => {
    const plan = (tailwind: boolean) => {
      const { options } = resolveAppConfig({ root, options: { tailwind } });
      expect(options).toMatchObject({ tailwind });
      return resolveStylePlan({
        root,
        tailwind: options.tailwind,
        declarations: [],
      });
    };
    expect(plan(false)).toBeUndefined();
    expect(plan(true)?.provider).toBe('tailwind');
  });
});

test('options: type violations fail closed with the offending key named', () => {
  const cases: Array<Record<string, unknown>> = [
    { renderer: 'preact' },
    { dirs: { routes: 42 } },
    { dirs: 'app' },
    { routesDir: '' },
    { layout: { import: '' } },
    { layout: true },
    { packageIslands: '@acme/ui' },
    { packageIslands: [1, 2] },
    { head: { title: 42 } },
    { head: { stylesheets: '/a.css' } },
    { head: { stylesheets: [42] } },
    { head: { scripts: [{ defer: true }] } },
    { head: { scripts: [{ src: '' }] } },
    { head: { scripts: [{ src: '/a.js', defer: 'yes' }] } },
    { head: { scripts: [{ src: '/a.js', crossOrigin: 'sometimes' }] } },
    { head: { scripts: [{ src: '/a.js', injectsIslands: 'yes' }] } },
    { head: { scripts: ['/a.js'] } },
    // The boolean-only keys reject the not-yet-supported object form.
    { viewTransition: { types: ['fade'] } },
    { speculation: { eagerness: 'eager' } },
    { i18n: { locales: 'en', defaultLocale: 'en' } },
    { i18n: { locales: ['en'], defaultLocale: '' } },
    { build: { manifestBudget: { islandKB: 'big' } } },
    { styles: { tokens: 42 } },
    { tailwind: 'false' },
    { tailwind: { theme: 'app.css' } },
    { middleware: { corsOrigin: [1, 2] } },
    { middleware: { corsOrigin: 42 } },
    { middleware: { csp: { nonce: 'yes' } } },
    { csrf: { allowedOrigins: [42] } },
    { ssg: { dynamicRouteFailure: 'explode' } },
  ];
  for (const value of cases) {
    const code = errorCodeOf(() =>
      resolveAppConfig({
        root: process.cwd(),
        options: value,
      }),
    );
    expect(code, JSON.stringify(value)).toEqual('CONFIG_INVALID');
  }
});

test('options: a non-object options value fails closed', () => {
  for (const value of [null, [], 'config', 7, undefined]) {
    const code = errorCodeOf(() => assertValidOpenElementOptions(value));
    expect(code, JSON.stringify(value)).toEqual('CONFIG_INVALID');
  }
});

test('options: every framework option is accepted inline and resolved', async () => {
  await withApp((app) => {
    app.write('app/styles/theme.css', ':root { --brand: blue; }\n');
    const resolved = resolveAppConfig({
      root: app.root,
      options: {
        renderer: 'native',
        dirs: { routes: 'app/routes', islands: 'app/components', components: 'app/components' },
        layout: { import: './app/custom-layout.tsx', props: { site: 'x' } },
        packageIslands: ['@acme/ui'],
        head: {
          title: 'All options',
          description: 'desc',
          lang: 'en',
          favicon: '/favicon.svg',
          stylesheets: ['/x.css'],
          scripts: [{ src: '/x.js' }],
        },
        styles: { tokens: 'app/styles/theme.css' },
        i18n: { locales: ['en', 'zh'], defaultLocale: 'en' },
        viewTransition: true,
        tailwind: { theme: ['app/styles/theme.css'] },
        speculation: { eagerness: 'moderate', prerender: ['/about'] },
        build: { outDir: 'dist', manifestBudget: { islandKB: 100 } },
        middleware: {
          corsOrigin: ['https://example.com'],
          securityHeaders: true,
          csp: { policy: "default-src 'self'" },
        },
        csrf: { allowedOrigins: ['https://example.com'] },
        ssg: { dynamicRouteFailure: 'warn' },
        adapters: [],
        criticalAssets: {},
        island: { upgradeStrategy: 'idle' },
        ssr: { noExternal: ['lit'] },
        budgets: { islandKB: 100 },
        ledger: true,
      },
    });
    expect(resolved.options.layout).toEqual({
      tagName: 'custom-layout',
      import: './app/custom-layout.tsx',
      props: { site: 'x' },
    });
    expect(resolved.options.html).toEqual({ title: 'All options', lang: 'en' });
    expect(resolved.options.packageIslands).toEqual(['@acme/ui']);
    expect(resolved.options.ssr).toEqual({ noExternal: ['lit', '@acme/ui'] });
    expect(resolved.options.tailwind).toEqual({ theme: ['app/styles/theme.css'] });
    expect(resolved.options.middleware).toMatchObject({
      corsOrigin: ['https://example.com'],
      securityHeaders: true,
    });
    expect(resolved.options.speculation).toEqual({
      eagerness: 'moderate',
      prerender: ['/about'],
    });
    expect(resolved.options.csrf).toEqual({ allowedOrigins: ['https://example.com'] });
    expect(resolved.options.ssg).toEqual({ dynamicRouteFailure: 'warn' });
    expect(resolved.headAssets.headFragments?.[0]).toContain('--brand: blue');
    expect(resolved.headAssets.stylesheets).toEqual(['/x.css']);
    expect(resolved.headAssets.scripts).toEqual([{ src: '/x.js' }]);
  });
});

test('options: nested island, budgets and criticalAssets keys are validated', () => {
  expect(() =>
    assertValidOpenElementOptions({
      criticalAssets: {
        fonts: [],
        styles: [],
        inlineScripts: [],
        allowExternalRenderBlocking: true,
        minifyInlineStyles: false,
        origin: 'https://example.com',
      },
      island: { upgradeStrategy: 'visible' },
      budgets: { islandKB: 10, pageKB: 20, totalJsKB: 30 },
    }),
  ).not.toThrow();

  const cases: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['island typo', { island: { strategy: 'idle' } }],
    ['budgets typo', { budgets: { islandKb: 10 } }],
    ['criticalAssets typo', { criticalAssets: { minifyInlineStyle: true } }],
  ];
  for (const [label, value] of cases) {
    expect(
      errorCodeOf(() => assertValidOpenElementOptions(value)),
      label,
    ).toEqual('CONFIG_UNKNOWN_KEY');
  }
});

test('options: explicit overrides beat the conventions', async () => {
  await withApp((app) => {
    app.write('package.json', JSON.stringify({ name: 'convention-app' }));
    app.write('app/styles/tokens.css', ':root { --brand: red; }\n');
    app.write('app/layout.tsx', 'export default class Shell {}\n');
    app.write('app/styles/brand.css', ':root { --brand: blue; }\n');

    const resolved = resolveAppConfig({
      root: app.root,
      options: {
        layout: { import: './app/components/other-shell.tsx', props: { siteName: 'Custom' } },
        head: { title: 'Custom title', favicon: '/favicon.svg' },
        styles: { tokens: 'app/styles/brand.css' },
        middleware: { corsOrigin: ['https://example.com'] },
      },
    });
    expect(resolved.options.layout).toEqual({
      tagName: 'other-shell',
      import: './app/components/other-shell.tsx',
      props: { siteName: 'Custom' },
    });
    expect(resolved.options.html?.title).toEqual('Custom title');
    expect(resolved.options.middleware).toEqual({ corsOrigin: ['https://example.com'] });
    const fragments = resolved.headAssets.headFragments ?? [];
    expect(fragments[0].includes('--brand: blue'), fragments[0]).toBeTruthy();
    expect(
      fragments.some((fragment) => fragment.includes('--brand: red')),
      'the convention tokens must not leak when styles.tokens overrides the path',
    ).toEqual(false);
    expect(
      fragments.some((fragment) => fragment.includes('<link rel="icon" href="/favicon.svg">')),
      'favicon must land in the head fragments',
    ).toBeTruthy();
  });
});

test('options: layout false opts out of the convention', async () => {
  await withApp((app) => {
    app.write('app/layout.tsx', 'export default class Shell {}\n');
    const resolved = resolveAppConfig({ root: app.root, options: { layout: false } });
    expect(resolved.options.layout).toEqual(false);
  });
});

test('options: styles.tokens pointing at a missing file fails closed', async () => {
  await withApp((app) => {
    const code = errorCodeOf(() =>
      resolveAppConfig({
        root: app.root,
        options: { styles: { tokens: 'app/styles/missing.css' } },
      }),
    );
    expect(code).toEqual('CONFIG_INVALID');
  });
});

test('options: head fragments preserve their exact order', async () => {
  await withApp((app) => {
    const resolved = resolveAppConfig({
      root: app.root,
      options: {
        head: {
          title: 'Site title',
          description: 'Site description',
          favicon: '/favicon.svg',
          ogImage: 'https://example.com/og.png',
        },
      },
    });
    expect(resolved.headAssets.headFragments).toEqual([
      '<link rel="icon" href="/favicon.svg">',
      '<meta property="og:title" content="Site title">',
      '<meta property="og:site_name" content="Site title">',
      '<meta property="og:description" content="Site description">',
      '<meta property="og:type" content="website">',
      '<meta property="og:image" content="https://example.com/og.png">',
      '<meta name="twitter:card" content="summary_large_image">',
    ]);
  });
});

test('options: an explicit head block without title suppresses the site-level og pair', async () => {
  await withApp((app) => {
    app.write('package.json', JSON.stringify({ name: 'handle-app' }));
    const resolved = resolveAppConfig({
      root: app.root,
      options: { head: { scripts: [{ src: '/theme.js' }] } },
    });
    // The package.json name still fills the document <title> channel.
    expect(resolved.options.html).toEqual({ title: 'handle-app' });
    // …but the site-level og block honors explicit configuration only: a head
    // block that omits `title` must not emit og:title/og:site_name/og:type —
    // the page-level head owns them, and a second block would trip strict
    // locators (the fresh-clone Site E2E double-emission failure).
    const fragments = resolved.headAssets.headFragments ?? [];
    expect(resolved.headAssets.scripts).toEqual([{ src: '/theme.js' }]);
    expect(
      fragments.some((fragment) => fragment.includes('og:')),
      `no site-level og meta without an explicit head.title: ${JSON.stringify(fragments)}`,
    ).toEqual(false);
  });
});

test('options: an accepted head key without a handler fails closed', () => {
  const acceptedKeys = OPEN_ELEMENT_HEAD_KEYS as string[];
  const originalLength = acceptedKeys.length;
  acceptedKeys.push('futureKey');
  try {
    assertThrowsIncludes(
      () =>
        resolveAppConfig({
          root: process.cwd(),
          options: {},
        }),
      OpenElementError,
      'futureKey',
    );
  } finally {
    acceptedKeys.length = originalLength;
  }
});

test('config: tagNameFromModule derives shell tags from module basenames', () => {
  // The convention tag itself is explicit (CONVENTION_LAYOUT_TAG): derivation
  // is only for custom imports, and hyphenless basenames derive hyphenless
  // tags (callers must point at a valid custom-element name).
  expect(tagNameFromModule('./app/layout.tsx')).toEqual('layout');
  expect(tagNameFromModule('./app/components/open-layout.tsx')).toEqual('open-layout');
  expect(tagNameFromModule('app/components/siteLayout.ts')).toEqual('site-layout');
  expect(tagNameFromModule('app/components/open_layout.tsx')).toEqual('open-layout');
});

// ─── alpha.4: `dirs` moves the conventions with the roots ───

test('config: resolveDirs shares a base so the conventions follow the move', () => {
  expect(resolveDirs(undefined)).toEqual({
    routes: 'app/routes',
    islands: 'app/components',
    components: 'app/components',
    base: 'app',
  });
  expect(
    resolveDirs({ routes: 'src/routes', islands: 'src/islands', components: 'src/components' }),
  ).toEqual({
    routes: 'src/routes',
    islands: 'src/islands',
    components: 'src/components',
    base: 'src',
  });
  // A partial override that leaves the three roots without a shared leading
  // segment moves only the overridden root; the conventions stay at `app`.
  expect(resolveDirs({ routes: 'src/pages' })).toEqual({
    routes: 'src/pages',
    islands: 'app/components',
    components: 'app/components',
    base: 'app',
  });
  // A trailing slash is filesystem noise, not a different root.
  expect(resolveDirs({ routes: 'src/routes/' }).routes).toEqual('src/routes');
  // The flat root spellings share the same convention-base rule.
  expect(resolveDirs(undefined, { routesDir: 'src/routes', islandsDir: 'src/components' })).toEqual(
    {
      routes: 'src/routes',
      islands: 'src/components',
      components: 'src/components',
      base: 'src',
    },
  );
  expect(resolveDirs({ routes: 'src/routes', islands: 'src/islands' })).toEqual(
    resolveDirs(undefined, { routesDir: 'src/routes', islandsDir: 'src/islands' }),
  );
  expect(resolveDirs({ routes: 'src/routes', islands: 'src/islands' }).base).toEqual('src');
});

test('options: dirs moves the tokens/layout conventions with the roots', async () => {
  await withApp((app) => {
    app.write('package.json', JSON.stringify({ name: 'moved-app' }));
    // The moved roots …
    app.write('src/styles/tokens.css', ':root { --brand: green; }\n');
    app.write('src/layout.tsx', 'export default class Shell {}\n');
    app.write('src/head.tsx', 'export default [];\n');
    // … and the defaults, which must NOT contribute.
    app.write('app/styles/tokens.css', ':root { --brand: red; }\n');
    app.write('app/layout.tsx', 'export default class OldShell {}\n');

    const resolved = resolveAppConfig({
      root: app.root,
      options: {
        dirs: { routes: 'src/routes', islands: 'src/islands', components: 'src/components' },
      },
    });
    expect(resolved.options.routesDir).toEqual('src/routes');
    expect(resolved.options.islandsDir).toEqual('src/islands');
    expect(resolved.options.layout).toEqual({
      tagName: 'app-layout',
      import: './src/layout.tsx',
      props: {},
    });
    const fragments = resolved.headAssets.headFragments ?? [];
    expect(fragments[0].includes('--brand: green'), fragments[0]).toBeTruthy();
    expect(
      fragments.some((fragment) => fragment.includes('--brand: red')),
      'the default app/ conventions must not leak once dirs moved the roots',
    ).toEqual(false);
    expect(resolved.conventions.map((use) => `${use.path}:${use.provides}`)).toEqual([
      'package.json:title',
      'src/head.tsx:head',
      'src/layout.tsx:layout',
      'src/styles/tokens.css:tokens',
    ]);
    expect(resolved.headConventionFile).toEqual('src/head.tsx');
  });
});

test('options: a partial dirs override leaves the conventions at their defaults', async () => {
  await withApp((app) => {
    app.write('app/styles/tokens.css', ':root { --brand: red; }\n');
    app.write('app/layout.tsx', 'export default class Shell {}\n');
    const resolved = resolveAppConfig({
      root: app.root,
      options: { dirs: { routes: 'src/pages' } },
    });
    expect(resolved.options.routesDir).toEqual('src/pages');
    // A `dirs` block states all three roots; the two the author omitted take
    // the documented defaults, and the conventions follow the shared base.
    expect(resolved.options.islandsDir).toEqual('app/components');
    expect(resolved.options.layout).toEqual({
      tagName: 'app-layout',
      import: './app/layout.tsx',
      props: {},
    });
    const fragments = resolved.headAssets.headFragments ?? [];
    expect(fragments[0].includes('--brand: red'), fragments[0]).toBeTruthy();
  });
});

// ─── alpha.4: packageIslands derives the SSR externalization list ───

test('options: packageIslands becomes the SSR noExternal list', () => {
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: { packageIslands: ['@acme/ui', '@acme/components'] },
  });
  expect(resolved.options.packageIslands).toEqual(['@acme/ui', '@acme/components']);
  // No `ssr.noExternal` key: the resolver derives it, so a listed package is
  // bundled rather than imported at run time.
  expect(resolved.options.ssr).toEqual({ noExternal: ['@acme/ui', '@acme/components'] });
});

test('options: an app without packageIslands derives no noExternal list', () => {
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: { renderer: 'native' },
  });
  expect(resolved.options.ssr).toEqual(undefined);
});

// ─── alpha15: packageIslands admits the 'auto' | 'manual' mode spellings ───

test('options: the mode spellings pass through and derive no noExternal', () => {
  // 'auto' is the default spelled out; 'manual' turns the derivation off.
  // Neither carries a package list — a mode string smeared into noExternal
  // would bundle the characters of the word.
  for (const spelling of ['auto', 'manual'] as const) {
    const resolved = resolveAppConfig({
      root: process.cwd(),
      options: { packageIslands: spelling },
    });
    expect(resolved.options.packageIslands, spelling).toEqual(spelling);
    expect(resolved.options.ssr, `no externalization derives from ${spelling}`).toEqual(undefined);
  }
});

test('options: an unknown mode string still fails closed', () => {
  const code = errorCodeOf(() =>
    resolveAppConfig({
      root: process.cwd(),
      options: { packageIslands: 'automatic' as never },
    }),
  );
  expect(code).toEqual('CONFIG_INVALID');
});

test('options: the derivation ADDS to an inline ssr.noExternal list', () => {
  // Replacing the caller's own list would silently un-bundle a package they
  // asked to bundle — the derivation is a union, deduplicated.
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: {
      packageIslands: ['@acme/ui', 'lit'],
      ssr: { noExternal: ['lit', 'some-cjs-package'] },
    },
  });
  expect(resolved.options.ssr).toEqual({
    noExternal: ['lit', 'some-cjs-package', '@acme/ui'],
  });
});

// ─── alpha.4: the structured head channel ───

test('options: head.scripts and head.stylesheets resolve to validated entries', () => {
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: {
      head: {
        stylesheets: ['/assets/site.css'],
        scripts: [
          { src: '/theme-init.js' },
          { src: '/prism.js', defer: true },
          { src: '/sri.js', defer: true, integrity: 'sha384-abc', crossOrigin: 'anonymous' },
          { src: '/chrome.js', injectsIslands: false },
        ],
      },
    },
  });
  expect(resolved.headAssets.stylesheets).toEqual(['/assets/site.css']);
  expect(resolved.headAssets.scripts).toEqual([
    { src: '/theme-init.js' },
    { src: '/prism.js', defer: true },
    { src: '/sri.js', defer: true, integrity: 'sha384-abc', crossorigin: 'anonymous' },
    { src: '/chrome.js', injectsIslands: false },
  ]);
});

test('options: head.scripts serialize into real <script> tags', () => {
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: {
      head: { scripts: [{ src: '/theme-init.js' }, { src: '/prism.js', defer: true }] },
    },
  });
  const built = serializeHeadExtras(resolved.headAssets, (css) => css);
  expect(built?.includes('<script src="/theme-init.js"></script>'), built).toBeTruthy();
  expect(built?.includes('<script defer src="/prism.js"></script>'), built).toBeTruthy();
});

test('options: a head.stylesheets entry cannot smuggle a javascript: URL', () => {
  const resolved = resolveAppConfig({
    root: process.cwd(),
    options: { head: { stylesheets: ['javascript:alert(1)'] } },
  });
  assertThrowsIncludes(
    () => serializeHeadExtras(resolved.headAssets, (css) => css),
    Error,
    'javascript:',
  );
});

test('options: structural head content lives in app/head.tsx, not in options', () => {
  const resolved = resolveAppConfig({ root: process.cwd(), options: {} });
  // No raw-fragment key exists on the option surface; the convention is the
  // only route to structural head content.
  expect(OPEN_ELEMENT_OPTION_KEYS.includes('inject')).toEqual(false);
  expect(resolved.headConventionFile).toEqual(null);
});
