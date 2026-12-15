import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { OROS_DIR } from '../lib/release-roster.ts';

const root = await mkdtemp(join(tmpdir(), 'oros-'));
const author = join(root, 'library');
const reader = join(root, 'reader');
const product = resolve(import.meta.dirname, '../..', OROS_DIR);
function npm(cwd: string, ...args: string[]) {
  return execFileSync('npm', [...args, '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

try {
  await mkdir(join(author, 'docs/zh'), { recursive: true });
  await mkdir(reader);
  const archive = npm(product, 'pack', '--silent', '--pack-destination', root);
  const manifest = {
    name: 'acme-counter',
    version: '2.3.4',
    type: 'module',
    exports: { '.': './index.js', './agent-docs.json': './agent-docs.json' },
    files: ['index.js', 'agent-docs', 'agent-docs.json'],
  };
  await writeFile(join(author, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(author, 'index.js'), 'export const count = n => n + 1;');
  npm(
    author,
    'install',
    '-D',
    join(root, archive),
    '@doc-kit/cli@1.1.3',
    '@doc-kit/core@1.4.1',
    '@openelement/element@1.0.0-alpha.19',
  );
  for (const [dir, lang, title] of [
    ['', 'en', 'Welcome'],
    ['zh/', 'zh', '欢迎'],
  ]) {
    await writeFile(
      join(author, 'docs', dir, 'start.md'),
      `---
lang: ${lang}
---
# ${title}

[Next](${dir ? '../' : './'}next.md)

## Show

\`\`\`js
import { count } from 'acme-counter';
console.log(count(2)); // 3
\`\`\`

## Show

Done.
`,
    );
  }
  await writeFile(join(author, 'docs/next.md'), 'Headingless page.');
  execFileSync(
    process.execPath,
    [
      'node_modules/@doc-kit/cli/bin/cli.mjs',
      'generate',
      '-i',
      'docs/**/*.md',
      '-t',
      '@openelement/oros/generator',
      '-t',
      '@openelement/oros/manual',
      '-t',
      'json',
      '-o',
      'dist',
    ],
    { cwd: author },
  );
  const html = await readFile(join(author, 'dist/zh/start.html'), 'utf8');
  for (const value of ['lang="zh"', '欢迎', 'href="../next.html"', 'id="show-1"'])
    assert.ok(html.includes(value), value);
  for (const file of ['agent-docs', 'agent-docs.json'])
    await rename(join(author, 'dist', file), join(author, file));
  const library = npm(author, 'pack', '--silent');
  await writeFile(join(reader, 'package.json'), '{}');
  npm(reader, 'install', '--offline', join(author, library));
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { readFileSync } from 'node:fs';
    import assert from 'node:assert/strict';
    const url = import.meta.resolve('acme-counter/agent-docs.json');
    const read = file => JSON.parse(readFileSync(new URL(file, url)));
    const index = read(url);
    assert.equal(index.version, '2.3.4');
    assert.equal(index.name, 'acme-counter');
    const page = read(index.tasks.find(t => t.lang === 'en' && t.file.endsWith('/start.json')).file);
    assert.equal(page[2].anchor, 'show-1');
    assert.match(page[1].markdown, /import [{] count [}] from 'acme-counter'/);
    assert.equal((await import(index.name)).count(2), 3);
    assert.throws(() => import.meta.resolve('@openelement/oros/manual'));
    assert.throws(() => import.meta.resolve('@doc-kit/core'));
  `,
    ],
    { cwd: reader },
  );
  console.log(`Oros: ${archive} generated translated HTML and an offline manual for ${library}`);
} finally {
  await rm(root, { recursive: true, force: true });
}
