// The CLI and the standalone builder must share Doc Kit's configuration.
import { satisfies } from 'semver';
import manifest from './package.json' with { type: 'json' };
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
export { getConfig };
export async function metadata(input) {
  const config = await setConfig({ input, target: ['@doc-kit/core/metadata'], threads: 1 });
  const [entries] = await createGenerator().runGenerators(config);
  return entries;
}
