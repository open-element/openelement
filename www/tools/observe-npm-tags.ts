/**
 * Collect read-only npm evidence separately from the reproducible site build.
 *
 * From the repository root:
 *   vp run --no-cache --fail-if-no-match --filter @openelement/www observe:npm-tags .tmp/npm-tags.json
 *   OPENELEMENT_NPM_OBSERVATION_FILE=.tmp/npm-tags.json vp run --no-cache site:build
 *
 * Create the output directory first. Use the same input for check:content-data.
 * A build without the variable makes no npm queries. Failed queries are
 * recorded as unavailable, separately from successful answers with absent tags.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { npmRegistryEvidence } from '../../tools/release/registry-sync.ts';
import type { NpmTagObservation } from '../lib/npm-tag-observation.ts';

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length > 0) {
  throw new Error('usage: vp run --filter @openelement/www observe:npm-tags <output.json>');
}

const { packages } = JSON.parse(
  await readFile(new URL('../../docs/release/release-state.json', import.meta.url), 'utf8'),
) as { packages: Array<{ name: string }> };
const observedAt = new Date().toISOString();
const observations = await Promise.all(
  packages.map(async ({ name }) => {
    try {
      const { distTags } = await npmRegistryEvidence(name);
      return [name, { latest: distTags.latest, alpha: distTags.alpha }] as const;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return [name, null] as const;
    }
  }),
);
const observation: NpmTagObservation = { observedAt, packages: Object.fromEntries(observations) };
await writeFile(output, JSON.stringify(observation, null, 2) + '\n', { flag: 'wx' });
