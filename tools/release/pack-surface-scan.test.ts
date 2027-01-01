import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  findLegacyCompilerDependencyViolations,
  findResidualPrivateSpecifiers,
  findUndocumentedSubpaths,
  scanPackedPackage,
  verifyManual,
} from './pack-surface-scan.ts';

test('a bin-only manifest with only the injected manual export passes verifyManual', () => {
  const packageJson = {
    name: '@openelement/create',
    version: '1.0.0-beta.3',
    type: 'module',
    exports: { './agent-docs.json': './agent-docs.json' },
    bin: { 'openelement-create': './src/cli.js' },
    engines: { node: '>=22.12.0' },
  };
  const index = {
    schema: 1,
    name: packageJson.name,
    version: packageJson.version,
    exports: packageJson.exports,
    bin: packageJson.bin,
    engines: packageJson.engines,
    tasks: [
      {
        title: 'Offline task — Build a starter',
        anchor: 'offline-task--build-a-starter',
        lang: 'en',
        file: 'agent-docs/create/README.json',
        environment: 'Node',
        command: 'openelement-create',
        symbols: ['--no-install'],
      },
    ],
  };
  const records = [
    {
      title: 'Offline task — Build a starter',
      anchor: 'offline-task--build-a-starter',
      markdown: 'Use the CLI.',
    },
  ];
  const files = new Map<string, string>([
    ['package.json', JSON.stringify(packageJson)],
    ['agent-docs.json', JSON.stringify(index)],
    ['agent-docs/create/README.json', JSON.stringify(records)],
  ]);
  expect(() => verifyManual((file) => files.get(file))).not.toThrow();
});

test('verifyManual fails closed for bin-only packages without the manual export', () => {
  const packageJson = {
    name: '@openelement/create',
    version: '1.0.0-beta.3',
    type: 'module',
    bin: { 'openelement-create': './src/cli.js' },
  };
  const index = {
    schema: 1,
    name: packageJson.name,
    version: packageJson.version,
    bin: packageJson.bin,
    tasks: [],
  };
  const files = new Map<string, string>([
    ['package.json', JSON.stringify(packageJson)],
    ['agent-docs.json', JSON.stringify(index)],
  ]);
  expect(() => verifyManual((file) => files.get(file))).toThrow(/Missing manual export/);
});

test('README subpath documentation ignores bin-only packages without exports', () => {
  expect(
    findUndocumentedSubpaths('@openelement/create', undefined, '# @openelement/create'),
  ).toEqual([]);
  expect(
    findUndocumentedSubpaths(
      '@openelement/create',
      { './agent-docs.json': './agent-docs.json' },
      'The installed `./agent-docs.json` index links to this task.',
    ),
  ).toEqual([]);
});

test('residual private specifier scan detects static, export, dynamic and type imports', () => {
  const source = `
// import '@openelement/compiler/comment-only';
const text = "@openelement/protocol/string-only";
import { x } from '@openelement/compiler/internal/foo';
export * from '@openelement/protocol/errors';
const lazy = import('@openelement/ui/button');
type T = import('@openelement/protocol/errors').OpenElementError;
const legacy = require('@openelement/compiler');
import { ok } from '@openelement/element';
`;
  expect(findResidualPrivateSpecifiers(source, 'bundle.js')).toEqual([
    { specifier: '@openelement/compiler/internal/foo', line: 4 },
    { specifier: '@openelement/protocol/errors', line: 5 },
    { specifier: '@openelement/ui/button', line: 6 },
    { specifier: '@openelement/protocol/errors', line: 7 },
    { specifier: '@openelement/compiler', line: 8 },
  ]);
});

test('scanPackedPackage fails closed on residual private imports in shipped .js and .d.ts', () => {
  const elementPackage = JSON.parse(
    readFileSync(new URL('../../packages/element/package.json', import.meta.url), 'utf8'),
  );
  const rootPackage = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const manifest = {
    ...elementPackage,
    homepage: 'https://openelement.org',
    engines: rootPackage.engines,
    sideEffects: false,
  };
  const subpaths = Object.keys(elementPackage.exports).join(' ');
  const files = new Map<string, string>([
    ['package/package.json', JSON.stringify(manifest)],
    ['package/README.md', subpaths],
    ['package/src/index.js', "import { OpenElementError } from '@openelement/protocol/errors';\n"],
    [
      'package/src/index.d.ts',
      "export type { X } from '@openelement/compiler/internal/typescript';\n",
    ],
    [
      'package/src/clean.js',
      "// import '@openelement/protocol/errors';\nconst text = '@openelement/ui/button';\n",
    ],
    ['package/src/ui.js', "export { Button } from '@openelement/ui/button';\n"],
  ]);
  const violations = scanPackedPackage('@openelement/element', files);
  const messages = violations.map((violation) => `${violation.path}: ${violation.message}`);
  expect(messages).toContain(
    "src/index.js: packed module still imports or exports private package specifier '@openelement/protocol/errors' (line 1)",
  );
  expect(messages).toContain(
    "src/index.d.ts: packed module still imports or exports private package specifier '@openelement/compiler/internal/typescript' (line 1)",
  );
  expect(messages).toContain(
    "src/ui.js: packed module still imports or exports private package specifier '@openelement/ui/button' (line 1)",
  );
  expect(messages.filter((message) => message.includes('clean.js'))).toEqual([]);
});

test('packed Element rejects legacy TypeScript and PostCSS dependencies or peers', () => {
  const clean = {
    name: '@openelement/element',
    dependencies: { '@openelement/url-pattern-list': '>=0.6.7' },
  };
  expect(findLegacyCompilerDependencyViolations('@openelement/element', clean)).toEqual([]);
  expect(findLegacyCompilerDependencyViolations('@openelement/router', {})).toEqual([]);

  const violations = findLegacyCompilerDependencyViolations('@openelement/element', {
    dependencies: { postcss: '>=8.5.34', typescript: '>=6.0.2' },
    peerDependencies: { postcss: '>=8.5.34', typescript: '>=6.0.2' },
    peerDependenciesMeta: { postcss: { optional: true }, typescript: { optional: true } },
  });
  expect(violations.map((violation) => violation.message)).toEqual([
    "packed dependencies must not include legacy compiler dependency 'postcss'",
    "packed manifest must not declare legacy compiler peer 'postcss'",
    "packed dependencies must not include legacy compiler dependency 'typescript'",
    "packed manifest must not declare legacy compiler peer 'typescript'",
  ]);
});
