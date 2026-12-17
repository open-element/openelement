/** Read only. Exercise both npm view response formats with the release CLI. */
import { npmRegistryEvidence } from './registry-sync.ts';
import { registryIntegrity } from './publish-npm-candidate.ts';
import { runWithOutput } from '../lib/node-command.ts';

export async function checkPublishedPackage(pkg: string): Promise<void> {
  const name = '@openelement/' + pkg;
  const { distTags, versions } = await npmRegistryEvidence(name);
  const version = distTags.latest;
  if (!version || !versions.includes(version))
    throw new Error(name + ' has no published latest version');
  if (!(await registryIntegrity(name, version)))
    throw new Error(name + ' has no SHA-512 integrity');
}

if (import.meta.main) {
  const cli = await runWithOutput('npm', ['--version']);
  if (!cli.success || cli.stdout.trim() !== process.env.RELEASE_NPM)
    throw new Error('Expected the pinned publishing CLI');
  const selected = process.env.PACKAGES;
  if (!selected) throw new Error('Missing preflight package selection');
  await Promise.all(selected.split(',').map(checkPublishedPackage));
  console.log('Registry preflight passed for ' + selected);
}
