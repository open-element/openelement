import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseAllDocuments } from 'yaml';

const dependency = '@openelement/url-pattern-list';
const fixture = 'tests/fixtures/url-pattern-list-audit';

function read(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

test('npm verifies the exact url-pattern-list tarball consumed by Router', () => {
  const version = JSON.parse(read('packages/router/package.json')).dependencies[dependency];
  expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  // pnpm stores package-manager dependencies in a separate YAML document.
  const documents = parseAllDocuments(read('pnpm-lock.yaml'));
  expect(documents.flatMap((doc) => doc.errors)).toEqual([]);
  const workspaces = documents
    .map((doc) => doc.toJS())
    .filter((doc) => doc?.importers?.['packages/router']);
  expect(workspaces).toHaveLength(1);
  const [workspace] = workspaces;
  expect(workspace.importers['packages/router'].dependencies[dependency]).toEqual({
    specifier: version,
    version,
  });
  const { integrity } = workspace.packages[`${dependency}@${version}`].resolution;
  expect(integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);

  const manifest = JSON.parse(read(`${fixture}/package.json`));
  const lock = JSON.parse(read(`${fixture}/package-lock.json`));
  expect(manifest.dependencies).toEqual({ [dependency]: version });
  expect(lock.packages[''].dependencies).toEqual(manifest.dependencies);
  expect(lock.packages[`node_modules/${dependency}`]).toMatchObject({
    version,
    resolved: `https://registry.npmjs.org/${dependency}/-/url-pattern-list-${version}.tgz`,
    integrity,
  });
});
