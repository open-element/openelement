import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('../../', import.meta.url));
if (!process.argv[2]) throw Error('Pass the directory containing the three Beta 3 tarballs');
const candidate = resolve(process.argv[2]);
const productVersion = JSON.parse(
  await readFile(join(repo, 'packages/router/package.json'), 'utf8'),
).version;
const orosVersion = JSON.parse(await readFile(join(repo, 'oros/package.json'), 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'oe-beta3-site-'));
const site = join(root, 'www');
await mkdir(site);
execFileSync('pnpm', ['--filter', '@openelement/oros', 'build'], { cwd: repo, stdio: 'inherit' });
execFileSync('pnpm', ['pack', '--pack-destination', root], {
  cwd: join(repo, 'oros'),
  stdio: 'inherit',
  env: { ...process.env, npm_config_ignore_scripts: 'true' },
});
const orosTarball = join(root, `openelement-oros-${orosVersion}.tgz`);
await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
execFileSync(
  'npm',
  [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    ...['element', 'router', 'create'].map((name) =>
      join(candidate, `openelement-${name}-${productVersion}.tgz`),
    ),
    orosTarball,
    'vite@8.1.7',
    'typescript@6.0.3',
    '@types/node@26.5.0',
  ],
  { cwd: root, stdio: 'inherit' },
);
await symlink(join(root, 'node_modules'), join(site, 'node_modules'), 'dir');
for (const file of ['beta3', 'content', 'vite.beta3.config.ts']) {
  await cp(join(repo, 'www', file), join(site, file), {
    recursive: true,
    filter: (source) =>
      !source.split(/[\\/]/).some((part) => ['dist', 'dist-public', '.openElement'].includes(part)),
  });
}
execFileSync(process.execPath, ['beta3/build.mjs'], { cwd: site, stdio: 'inherit' });
const output = join(site, 'beta3/dist-public');
const ledger = JSON.parse(await readFile(join(output, 'oe-ledger.json'), 'utf8'));
assert.ok(ledger.pages.length >= 50);
for (const file of [
  'index.html',
  'zh/index.html',
  'reference/element/index.html',
  'zh/reference/router/index.html',
  'pagefind/pagefind.js',
  'sitemap.xml',
  'llms.txt',
  'reference-index.json',
  'assets/inter.woff2',
]) {
  assert.ok((await readFile(join(output, file))).length, 'Empty output: ' + file);
}
assert.match(await readFile(join(output, 'zh/index.html'), 'utf8'), /lang="zh"/);
assert.match(await readFile(join(output, 'index.html'), 'utf8'), /Initial JavaScript/);
console.log('Independent Oros site verified', root, ledger.homepage);
