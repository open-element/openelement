// The CLI and the standalone builder must share Doc Kit's configuration.
import { satisfies } from 'semver';
import manifest from '../../package.json' with { type: 'json' };
const expected = '@doc-kit/core ' + manifest.peerDependencies['@doc-kit/core'];
let version;
try {
  version = (await import('@doc-kit/core/package.json', { with: { type: 'json' } })).default
    .version;
} catch (cause) {
  throw Error('Oros: missing ' + expected + ' at ' + import.meta.url, { cause });
}
if (!satisfies(version, manifest.peerDependencies['@doc-kit/core']))
  throw Error(
    `Oros expected ${expected}, found ${version} at ${import.meta.resolve('@doc-kit/core/package.json')}`,
  );
const { default: createGenerator } = await import('@doc-kit/core');
const { default: getConfig, setConfig } =
  await import('@doc-kit/core/utils/configuration/index.mjs');
const { findFiles, globParent } = await import('@doc-kit/core/utils/glob.mjs');
export { getConfig, globParent };
export const defaultInput = ['docs/**/*.{md,mdx,mdoc}'];
export async function metadata(input, options = {}) {
  const config = await setConfig({ input, target: ['@doc-kit/core/metadata'], threads: 1 });
  const { posix } = await import('node:path');
  const sources = new Map();
  for (const pattern of config.ast.input) {
    for (const file of findFiles(pattern, { ignore: config.ast.ignore })) {
      if (!/\.(mdx|mdoc)$/.test(file)) continue;
      const path = '/' + posix.relative(globParent(pattern), file).replace(/\.md(?:x|oc)$/, '');
      if (sources.has(path)) throw Error('Oros: conflicting document ' + path);
      sources.set(path, file);
    }
  }
  if (sources.size) config.ast.ignore = [...(config.ast.ignore ?? []), ...sources.values()];
  const [entries] = await createGenerator().runGenerators(config);
  if (sources.size) {
    const { compileDocument } = await import('./source.js');
    for (const [path, file] of sources) {
      if (entries.some((entry) => entry.path === path))
        throw Error('Oros: conflicting document ' + path);
      entries.push(...(await compileDocument(path, file, options)));
    }
  }
  return entries;
}
