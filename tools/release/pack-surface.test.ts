/**
 * pack-surface.test.ts — the npm facade check's own contract.
 *
 * Each case pins one acceptance clause of #1412 with fixtures, so a future
 * loosening of the scanner fails here instead of silently shipping a tarball
 * a consumer cannot read.
 */
import { expect, test } from 'vitest';
import {
  partitionViolations,
  findInternalReferences,
  findMetadataViolations,
  findMissingBinTargets,
  findModuleScopeGlobalWrites,
  findModuleScopeSeamInstalls,
  findUndeclaredSeamInstalls,
  findUndocumentedSubpaths,
  scanPackedPackage,
} from './pack-surface-scan.ts';
import { type PackSurfaceViolation } from './pack-surface-patterns.ts';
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

test('pack surface: every retained package declares a description (H6/M4-03)', () => {
  // The compiler packed without one: PACKAGE_DESCRIPTIONS had five keys and
  // JSON.stringify drops the undefined, so the tarball carried no
  // description and nothing asserted it. The set iterated is the retained
  // package line itself (M4-03), never a hand-maintained copy of it.
  for (const name of RETAINED_PACKAGE_NAMES) {
    const metadata = packedMetadata(name);
    expect(typeof metadata.description, name).toEqual('string');
    expect(
      findMetadataViolations(name, manifest(name), metadata),
      `${name}: packed facade must carry its description`,
    ).toEqual([]);
  }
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

test('pack surface: repository-internal paths and ADR citations are reported as advisories', () => {
  const cases: Array<[string, string]> = [
    ['comment', '// see packages/router/src/authoring.ts for the contract'],
    ['task', 'Regenerate with: deno task --cwd packages/ui generate:ui-manifest'],
    ['tools path', 'generator lives in tools/repo/generate-export-files.ts'],
    ['site path', 'wired in www/vite.config.ts'],
    // N2: every prefixed spelling of the same reference must fail too — the
    // original pattern only saw the bare form, so `./`/`../`/absolute/
    // installed-copy/backslash prefixes slipped through.
    ['dot-relative path', 'see ./packages/router/src/authoring.ts'],
    ['parent-relative path', 'see ../tools/repo/gate.ts'],
    ['absolute host path', 'see /Users/dev/openelement/packages/router/src/authoring.ts'],
    ['absolute CI path', 'see /home/runner/work/openelement/tools/repo/gate.ts'],
    ['absolute private path', 'see /private/tmp/openelement/tools/repo/gate.ts'],
    ['windows absolute path', 'see C:\\dev\\openelement\\packages\\router\\src\\authoring.ts'],
    ['windows relative path', 'see packages\\router\\src\\authoring.ts'],
    ['installed-copy path', 'node_modules/packages/x/y.ts'],
    ['installed-copy nested path', '/app/node_modules/tools/lib/process.ts'],
    ['internal ledger path', 'tracked in .zcode/plans/alpha15-debt-ledger.md'],
    ['adr id', 'compiled authoring (ADR-0143)'],
    ['adr spaced', 'authoring contract (ADR 0143)'],
    ['adr plural', 'historic decision records (ADRs) are maintainer vocabulary'],
  ];
  for (const [label, line] of cases) {
    const violations = findInternalReferences('@openelement/element', 'src/index.js', line);
    expect(violations.length, `${label} must be reported: ${line}`).toEqual(1);
    expect(violations[0].line).toEqual(1);
    expect(violations[0].severity).toEqual('advisory');
    expect(partitionViolations(violations)).toEqual({ blocking: [], advisory: violations });
  }
});

test('pack surface: only consumer contracts block; text hygiene stays advisory', () => {
  // The #1708 failure class: a correct JSDoc comment mentioning a decision
  // record must be visible, but must not stop a PR push.
  const adr = findInternalReferences(
    '@openelement/element',
    'src/index.js',
    'compiled authoring (ADR-0143)',
  );
  expect(adr).toHaveLength(1);
  expect(partitionViolations(adr)).toEqual({ blocking: [], advisory: adr });

  // A consumer-facing contract has no severity override: it stays blocking.
  const contract = findMetadataViolations(
    '@openelement/element',
    manifest('@openelement/element', { homepage: 'https://wrong.example' }),
    ELEMENT_METADATA,
  );
  expect(contract.length).toBeGreaterThan(0);
  expect(contract[0].severity).toBeUndefined();
  expect(partitionViolations(contract).blocking).toEqual(contract);

  // Mixed input: only the contract stops the run.
  const mixed = partitionViolations([...adr, ...contract]);
  expect(mixed.blocking).toEqual(contract);
  expect(mixed.advisory).toEqual(adr);
});

test('pack surface: ordinary prose and package-relative paths pass', () => {
  const accepted = [
    // The word "tests" in prose, not a repository directory reference.
    '/** Install the process-wide hook (replaceable for tests, HMR, multi-app pages). */',
    "import { OpenElement } from './internal/core/errors.js';",
    "import manifestData from './generated-manifest.json' with { type: 'json' };",
    'deno task generate:ui-manifest',
    'docs/ is where the consumer keeps their own files',
    // N2 guardrails: public URLs keep their path segments without being local
    // repository references (the absolute-path form only trusts machine roots).
    '// MDN: https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@view-transition',
    'https://openelement.org/docs/guide/getting-started',
    'https://github.com/open-element/openelement/tree/main/docs/adr',
    // A larger name that merely ends in a guarded directory is not a path.
    'toolspackages/router',
  ];
  for (const line of accepted) {
    expect(
      findInternalReferences('@openelement/element', 'src/index.js', line),
      `must pass: ${line}`,
    ).toEqual([]);
  }
});

test('pack surface: undocumented export subpaths fail, documented ones pass', () => {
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
    ['package/src/html.js', '// see docs/adr/ADR-0150 for the trust boundary'],
  ]);
  const violations = scanPackedPackage('@openelement/element', files);
  // One line, two independent rules: a repository path and a decision citation.
  expect(violations.length).toEqual(2);
  expect(violations[0].path).toEqual('src/html.js');
  expect(violations[0].line).toEqual(1);
  expect(violations[0].message).toContain('docs/');
  expect(violations[1].message).toContain('decision-record');
});

test('pack surface: a missing packed manifest fails closed', () => {
  const violations = scanPackedPackage('@openelement/element', new Map());
  expect(violations.length).toEqual(1);
  expect(violations[0].message).toContain('missing package/package.json');
});

test('pack surface: module-scope global writes are found, nested ones are not', () => {
  const offending = [
    'globalThis.customElements = {};',
    'window.__openElement = true;',
    'document.adoptedStyleSheets = [];',
    'Object.defineProperty(globalThis, "openElement", {});',
    "customElements['x'] = 1;",
  ];
  for (const line of offending) {
    const found = findModuleScopeGlobalWrites(line);
    expect(found.length, `must fail: ${line}`).toEqual(1);
  }

  const accepted = [
    // Inside a function, an arrow callback, or a block: import-time free.
    'function install() {\n  globalThis.customElements = {};\n}',
    'const install = () => {\n  window.__x = 1;\n};',
    'if (needsPolyfill()) {\n  document.x = 1;\n}',
    // Inside an emitted template literal (the SSR polyfill banner shape).
    'export function banner() {\n  return `\nif (typeof globalThis.customElements === "undefined") {\n  globalThis.customElements = {};\n}\n`;\n}',
    // Inside a string or a comment.
    'const sample = "globalThis.customElements = {};";',
    '// globalThis.customElements = {};',
    '/*\nglobalThis.customElements = {};\n*/',
    // An indented write is not a module-scope statement head.
    '  globalThis.customElements = {};',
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
  const offending = ['installBlockBuilders(blockBuilders);', 'installSeamThing(other);'];
  for (const line of offending) {
    const found = findModuleScopeSeamInstalls(line);
    expect(found.length, `must fail: ${line}`).toEqual(1);
  }

  const accepted = [
    // Inside a function or a block: not an import-time install.
    'function wire() {\n  installBlockBuilders(blockBuilders);\n}',
    'if (ready) {\n  installBlockBuilders(blockBuilders);\n}',
    // An indented call is not a module-scope statement head.
    '  installBlockBuilders(blockBuilders);',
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
