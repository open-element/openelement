import { execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';

import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const build = () =>
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)),
      'build',
      '--config',
      'vite.beta3.config.ts',
    ],
    { cwd: root, stdio: 'inherit' },
  );
import { fileURLToPath } from 'node:url';
build();
const ledgerPath = new URL('./dist-public/oe-ledger.json', import.meta.url);
const first = JSON.parse(await readFile(ledgerPath, 'utf8'));
await writeFile(
  new URL('./.openElement/beta3-ledger.ts', import.meta.url),
  'export const homepageMetrics = ' + JSON.stringify(first.homepage) + ';\n',
);
build();
const final = JSON.parse(await readFile(ledgerPath, 'utf8'));
assert.deepEqual(
  final.homepage,
  first.homepage,
  'Homepage measurements changed during the second build',
);
// Keep the deployment locations used by the site workflow and static server.
for (const directory of ['dist', 'dist-public']) {
  const destination = new URL('../' + directory, import.meta.url);
  await rm(destination, { recursive: true, force: true });
  await cp(new URL('./' + directory, import.meta.url), destination, { recursive: true });
}
console.log('Verified homepage measurements', final.homepage);
