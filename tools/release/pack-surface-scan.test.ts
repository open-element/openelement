import { expect, test } from 'vitest';
import { findUndocumentedSubpaths, verifyManual } from './pack-surface-scan.ts';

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
