/**
 * pack-surface.test.ts — the npm facade check's own contract.
 *
 * Each case pins one acceptance clause of #1412 with fixtures, so a future
 * loosening of the scanner fails here instead of silently shipping a tarball
 * a consumer cannot read.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import {
  type PackSurfaceViolation,
  findMetadataViolations,
  findMissingBinTargets,
  findModuleScopeGlobalWrites,
  findModuleScopeSeamInstalls,
  findUndeclaredSeamInstalls,
  findUndocumentedSubpaths,
  scanPackedPackage,
  verifyManual,
} from './pack-surface-scan.ts';
import { packedMetadata } from './npm-manifest.ts';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';

const ELEMENT_METADATA = packedMetadata('@openelement/element');

/** A packed manifest for `name` carrying that package's expected facade. */
function manifest(
  name = '@openelement/element',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const metadata = packedMetadata(name);
  return {
    name,
    version: '1.0.0-alpha.2',
    description: metadata.description,
    homepage: metadata.homepage,
    keywords: metadata.keywords,
    engines: metadata.engines,
    sideEffects: metadata.sideEffects,
    ...(metadata.bin ? { bin: metadata.bin } : {}),
    ...(metadata.customElements ? { customElements: metadata.customElements } : {}),
    exports: { '.': {} },
    ...overrides,
  };
}

test('pack surface: metadata parity with packedMetadata()', () => {
  expect(findMetadataViolations('@openelement/element', manifest(), ELEMENT_METADATA)).toEqual([]);
});

test('pack surface: a missing or divergent facade field fails', () => {
  const fields: Array<[string, unknown]> = [
    ['description', undefined],
    ['description', 'some other description'],
    ['homepage', undefined],
    ['homepage', 'https://example.com'],
    ['keywords', ['openelement']],
    ['keywords', undefined],
    ['engines', { node: '>=18' }],
    ['engines', undefined],
    ['sideEffects', true],
    ['sideEffects', undefined],
  ];
  for (const [field, value] of fields) {
    const messages = findMetadataViolations(
      '@openelement/element',
      manifest('@openelement/element', { [field]: value }),
      ELEMENT_METADATA,
    ).map((violation) => violation.message);
    expect(messages.length, `${field}=${JSON.stringify(value)} must fail`).toEqual(1);
    expect(messages[0]).toContain(field);
  }
});

test('pack surface: retained package descriptions have one source', async () => {
  const descriptions = new Set<string>();
  for (const name of RETAINED_PACKAGE_NAMES) {
    const { description } = packedMetadata(name);
    expect(description.trim(), name).not.toBe('');
    descriptions.add(description);

    const path = `../../packages/${name.replace('@openelement/', '')}/package.json`;
    const source = JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')) as {
      description?: unknown;
    };
    expect(source.description, name).toBeUndefined();
  }
  expect(descriptions.size).toBe(RETAINED_PACKAGE_NAMES.length);
  expect(() => packedMetadata('@openelement/not-a-package')).toThrow('not a retained package');
});

test('pack surface: every retained package declares the Node 24.2 floor', () => {
  for (const name of [
    '@openelement/element',
    '@openelement/router',
    '@openelement/create',
    '@openelement/ui',
  ]) {
    expect(packedMetadata(name).engines, name).toEqual({ node: '>=24.2' });
  }
});

test('pack surface: create declares a Node-floor engine and a cli side effect', () => {
  const metadata = packedMetadata('@openelement/create');
  expect(metadata.engines).toEqual({ node: '>=24.2' });
  expect(metadata.sideEffects).toEqual(['./src/cli.js']);
  expect(
    findMetadataViolations('@openelement/create', manifest('@openelement/create'), metadata),
  ).toEqual([]);
  const violations = findMetadataViolations(
    '@openelement/create',
    manifest('@openelement/create', { sideEffects: false }),
    metadata,
  );
  expect(violations.length).toEqual(1);
  expect(violations[0].message).toContain('sideEffects');
});

test('pack surface: ui declares the packaged Custom Elements Manifest', () => {
  const metadata = packedMetadata('@openelement/ui');
  expect(metadata.customElements).toEqual('custom-elements.json');
  expect(findMetadataViolations('@openelement/ui', manifest('@openelement/ui'), metadata)).toEqual(
    [],
  );
  for (const value of [undefined, 'custom-elements.json.bak']) {
    const violations = findMetadataViolations(
      '@openelement/ui',
      manifest('@openelement/ui', { customElements: value }),
      metadata,
    );
    expect(violations.length, `customElements=${JSON.stringify(value)} must fail`).toEqual(1);
    expect(violations[0].message).toContain('customElements');
  }
  // Every other package declares no CEM, so the field stays exempt for them.
  expect(packedMetadata('@openelement/element').customElements).toBeUndefined();
});

test('pack surface: undocumented export subpaths fail, documented ones pass', () => {
  expect(
    findUndocumentedSubpaths(
      '@openelement/ui',
      { './theme': './theme.js' },
      '@openelement/ui/theme.css',
    ),
  ).toHaveLength(1);
  const readme = 'The package exposes `@openelement/element/compiler` and `/html`.';
  const undocumented = findUndocumentedSubpaths(
    '@openelement/element',
    { '.': './src/index.ts', './compiler': './src/compiler.ts', './logger': './src/logger.ts' },
    readme,
  );
  expect(undocumented.length).toEqual(1);
  expect(undocumented[0].message).toContain('@openelement/element/logger');
  expect(
    findUndocumentedSubpaths(
      '@openelement/element',
      { '.': './src/index.ts', './compiler': './src/compiler.ts' },
      readme,
    ),
  ).toEqual([]);
});

test('pack surface: scanPackedPackage reads the archive shape npm installs', () => {
  const files = new Map<string, string>([
    [
      'package/package.json',
      JSON.stringify(
        manifest('@openelement/element', {
          exports: { '.': './src/index.js', './html': './src/html.js' },
        }),
      ),
    ],
    ['package/README.md', 'Import `@openelement/element/html` for document helpers.'],
    ['package/src/index.js', "export * from './internal/core/errors.js';"],
    ['package/src/html.js', 'window.state = 1;'],
  ]);
  expect(scanPackedPackage('@openelement/element', files)).toEqual([
    {
      packageName: '@openelement/element',
      path: 'src/html.js',
      message: expect.stringContaining('module-scope global write'),
    },
  ]);
});

test('pack surface: default export expressions are scanned for import-time side effects', () => {
  const packageName = '@openelement/element';
  const files = new Map([
    ['package/package.json', JSON.stringify(manifest(packageName))],
    ['package/src/install.js', 'export default\ninstallClaimExecutor();'],
    ['package/src/write.js', 'export default\nglobalThis.oe = true;'],
    [
      'package/src/deferred.js',
      'export default () => (installClaimExecutor(), globalThis.oe = true);',
    ],
    ['package/src/generated.js', 'export default `installClaimExecutor(); globalThis.oe = true;`;'],
  ]);
  expect(scanPackedPackage(packageName, files)).toEqual([
    {
      packageName,
      path: 'src/install.js',
      message: expect.stringContaining('tree-shaken away: installClaimExecutor()'),
    },
    {
      packageName,
      path: 'src/write.js',
      message: expect.stringContaining(
        'module-scope global write contradicts "sideEffects": false: globalThis.oe = true',
      ),
    },
  ]);
});

test('pack surface: a missing packed manifest fails closed', () => {
  const violations = scanPackedPackage('@openelement/element', new Map());
  expect(violations.length).toEqual(1);
  expect(violations[0].message).toContain('missing package/package.json');
});

test('pack surface: module-scope global writes are found, nested ones are not', () => {
  const offending = [
    'globalThis.customElements = {};',
    '  globalThis.customElements = {};',
    'const open = /[{]/; window.x = true;',
    'globalThis.x /* note */ = 1;',
    'window["x"] += 1;',
    'self.count++;',
    'Object.defineProperty /* note */ (window, "x", {});',
    'window.__openElement = true;',
    'document.adoptedStyleSheets = [];',
    'Object.defineProperty(globalThis, "openElement", {});',
    "customElements['x'] = 1;",
    'globalThis.x = 1, markReady();',
    'Object.defineProperty(window, "x", { value: true }), init();',
  ];
  for (const line of offending) {
    const found = findModuleScopeGlobalWrites(line);
    expect(found.length, `must fail: ${line}`).toEqual(1);
  }

  const accepted = [
    'const n=1; window.x === 1;',
    'const n=1; window["x"];',
    'window["x"]();',
    'Object.defineProperty(local, "x", {});',
    // Function bodies and standalone control-flow blocks are outside this scan.
    'function install() {\n  globalThis.customElements = {};\n}',
    'const install = () => {\n  window.__x = 1;\n};',
    'if (needsPolyfill()) {\n  document.x = 1;\n}',
    // Inside an emitted template literal (the SSR polyfill banner shape).
    'export function banner() {\n  return `\nif (typeof globalThis.customElements === "undefined") {\n  globalThis.customElements = {};\n}\n`;\n}',
    // Inside a string or a comment.
    'const sample = "globalThis.customElements = {};";',
    '// globalThis.customElements = {};',
    '/*\nglobalThis.customElements = {};\n*/',
  ];
  for (const source of accepted) {
    expect(findModuleScopeGlobalWrites(source), `must pass: ${JSON.stringify(source)}`).toEqual([]);
  }
});

test('pack surface: a side-effect-free package with a module-scope write fails', () => {
  const files = new Map<string, string>([
    // Element declares an array (#1425), so this case uses a package that still
    // declares a flat `false`: the rule it pins is the flat claim's.
    ['package/package.json', JSON.stringify(manifest('@openelement/ui'))],
    ['package/README.md', ''],
    ['package/src/index.js', 'globalThis.__openElementBootstrap = true;'],
  ]);
  const violations = scanPackedPackage('@openelement/ui', files);
  expect(violations.length).toEqual(1);
  expect(violations[0].message).toContain('sideEffects');
  expect(violations[0].path).toContain('src/index.js');
});

test('pack surface: create keeps its side-effectful cli out of the scan', () => {
  const files = new Map<string, string>([
    ['package/package.json', JSON.stringify(manifest('@openelement/create'))],
    ['package/README.md', ''],
    ['package/src/cli.js', 'globalThis.__scaffoldOnImport = true;'],
  ]);
  // Create declares sideEffects: ['./src/cli.js'], so the write is expected.
  expect(scanPackedPackage('@openelement/create', files)).toEqual([]);
});

test('pack surface: a declared bin whose target is missing from the archive fails', () => {
  const files = new Map<string, string>([
    ['package/package.json', JSON.stringify(manifest('@openelement/router'))],
    ['package/README.md', ''],
    ['package/src/cli/cli.js', '#!/usr/bin/env node\n'],
  ]);
  // The declared target exists in the archive: the bin is deliverable.
  expect(
    findMissingBinTargets('@openelement/router', { openelement: './src/cli/cli.js' }, files),
  ).toEqual([]);
  // The same declaration with the payload absent is a broken command: npm
  // still writes the `.bin` shim, and it resolves to nothing.
  const missing = findMissingBinTargets(
    '@openelement/router',
    { openelement: './src/cli/absent.js' },
    files,
  );
  expect(missing.length).toEqual(1);
  expect(missing[0].path).toEqual('package.json');
  expect(missing[0].message).toContain("'./src/cli/absent.js'");
  expect(missing[0].message).toContain('missing from the packed archive');
  // Every declared name is checked, not just the first.
  const twoNames = findMissingBinTargets(
    '@openelement/create',
    { 'openelement-create': './src/cli.js', 'create-openelement': './src/other.js' },
    new Map([['package/src/cli.js', '#!/usr/bin/env node\n']]),
  );
  expect(twoNames.length).toEqual(1);
  expect(twoNames[0].message).toContain("'./src/other.js'");
  // The string form (npm's single-bin shorthand) is read too, and a package
  // that declares no bin produces no violations.
  expect(findMissingBinTargets('@openelement/router', './src/nowhere.js', files).length).toEqual(1);
  expect(findMissingBinTargets('@openelement/router', undefined, files)).toEqual([]);
});

test('pack surface: module-scope seam installs are found, deferred ones are not', () => {
  const offending = [
    'installBlockBuilders(blockBuilders);',
    'installSeamThing(other);',
    '  installBlockBuilders(blockBuilders);',
    'const n = 1; installMore(n);',
    'installFoo/* note */(1);',
    'installClaimExecutor(executor), markReady();',
    'const installed = (installClaimExecutor(executor), true);',
    'installClaimExecutor() && init();',
  ];
  for (const line of offending) {
    const found = findModuleScopeSeamInstalls(line);
    expect(found.length, `must fail: ${line}`).toEqual(1);
  }

  const accepted = [
    'installFoo;',
    'local.installFoo();',
    // Function bodies and standalone control-flow blocks are outside this scan.
    'function wire() {\n  installBlockBuilders(blockBuilders);\n}',
    'if (ready) {\n  installBlockBuilders(blockBuilders);\n}',
    'const wire = () => (installBlockBuilders(blockBuilders), true);',
    'const generated = `installBlockBuilders(blockBuilders);`;',
    // A factory call is not an install: it has no seam naming convention, and
    // Router's pure reachability imports must stay unflagged (#1425 scope).
    'createIslandScheduler({ log, win, doc });',
    'export { installBlockBuilders } from "./blocks-seam.js";',
  ];
  for (const source of accepted) {
    expect(findModuleScopeSeamInstalls(source), `must pass: ${JSON.stringify(source)}`).toEqual([]);
  }
});

test('pack surface: an undeclared seam install fails, a declared one passes', () => {
  const INSTALLER_PATH = 'src/install-probe.js';
  const packaged = (sideEffects: unknown): Map<string, string> =>
    new Map<string, string>([
      ['package/package.json', JSON.stringify(manifest('@openelement/element', { sideEffects }))],
      ['package/README.md', ''],
      ['package/src/index.js', "import './install-probe.js';"],
      [`package/${INSTALLER_PATH}`, 'installProbeRuntime(probeRuntime);'],
    ]);
  // Only the seam rule's findings: a fixture whose sideEffects differs from
  // packedMetadata() also trips the parity rule, which is not under test here.
  const seam = (sideEffects: unknown): PackSurfaceViolation[] =>
    scanPackedPackage('@openelement/element', packaged(sideEffects)).filter((violation) =>
      violation.message.includes('tree-shaken'),
    );

  // The #1425 shape: `false` lets a bundler drop the installer AND the bare
  // import that reaches it, so the packaged entry silently loses the seam.
  const undeclared = seam(false);
  expect(undeclared.length).toEqual(1);
  expect(undeclared[0].path).toContain(INSTALLER_PATH);

  // Wildcards and a flat `true` are honoured by the bundler.
  for (const declared of [[`./${INSTALLER_PATH}`, './src/index.js'], ['./src/**'], true] as const) {
    expect(seam(declared), `must pass with sideEffects=${JSON.stringify(declared)}`).toEqual([]);
  }

  // Naming only the importer is NOT enough: the installer body is still
  // side-effect-free on its own, which is exactly the half-dropped bundle.
  const importerOnly = seam(['./src/index.js']);
  expect(importerOnly.length).toEqual(1);
  expect(importerOnly[0].path).toContain(INSTALLER_PATH);

  expect(packedMetadata('@openelement/element').sideEffects).toBe(false);
});

test('pack surface: sideEffects globs preserve directory and basename boundaries', () => {
  const installers = [
    'install.js',
    'src/install.js',
    'src/preinstall.js',
    'src/nested/install.js',
    'src/nested/preinstall.js',
    'src/nested/Install.js',
    'src/.internal/install.js',
  ];
  const files = new Map(installers.map((path) => [`package/${path}`, 'installProbe();']));
  const excluded = (entry: string) =>
    findUndeclaredSeamInstalls('@openelement/element', [entry], files).map(({ path }) => path);

  expect(excluded('src/**/install.js')).toEqual([
    'install.js',
    'src/preinstall.js',
    'src/nested/preinstall.js',
    'src/nested/Install.js',
  ]);
  expect(excluded('install.js')).toEqual([
    'src/preinstall.js',
    'src/nested/preinstall.js',
    'src/nested/Install.js',
  ]);
  expect(excluded('./install.js')).toEqual(installers.slice(1));
  expect(excluded('./src/*.js')).toEqual([
    'install.js',
    'src/nested/install.js',
    'src/nested/preinstall.js',
    'src/nested/Install.js',
    'src/.internal/install.js',
  ]);
  expect(excluded('src')).toEqual(installers);
});

test('pack surface: sideEffects globs accept Windows path separators', () => {
  const path = String.raw`src\nested\install.js`;
  const files = new Map([[`package/${path}`, 'installProbe();']]);

  expect(findUndeclaredSeamInstalls('@openelement/element', ['src/**/install.js'], files)).toEqual(
    [],
  );
});

test('manual discovery rejects removed exports, stale versions and escaping task paths', () => {
  const key = './agent-docs.json';
  const pkg = manifest(undefined, { exports: { '.': {}, [key]: key } });
  const task = {
    file: 'agent-docs/start.json',
    title: 'Start',
    lang: 'en',
    anchor: 'start',
    environment: 'Browser',
    entry: pkg.name,
    symbols: ['signal'],
  };
  const index = {
    schema: 1,
    name: pkg.name,
    version: pkg.version,
    exports: pkg.exports,
    engines: pkg.engines,
    tasks: [task],
  };
  const check = (change: object) => {
    const files = new Map([
      ['package.json', JSON.stringify(pkg)],
      ['agent-docs.json', JSON.stringify({ ...index, ...change })],
      [task.file, JSON.stringify([{ title: 'Start', anchor: 'start', markdown: 'Example' }])],
    ]);
    verifyManual((path) => files.get(path));
  };
  check({});
  expect(() => check({ version: '9.9.9' })).toThrow('identity');
  expect(() => check({ schema: 2 })).toThrow('schema');
  expect(() => check({ exports: { '.': {}, './removed': './old.js', [key]: key } })).toThrow(
    'exports',
  );
  expect(() => check({ exports: { '.': { types: './old.d.ts' }, [key]: key } })).toThrow('exports');
  expect(() => check({ tasks: [{ ...task, anchor: 'stale' }] })).toThrow('records');
  for (const field of [
    { entry: '@openelement/element/removed' },
    { symbols: [null] },
    { diagnostics: 'OEC9042' },
  ])
    expect(() => check({ tasks: [{ ...task, ...field }] })).toThrow('task');
  for (const file of ['agent-docs/../test.json', '/test.json', 'agent-docs/%2f.json'])
    expect(() => check({ tasks: [{ ...task, file }] })).toThrow('path');
});
