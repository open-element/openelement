/** Bootstrap the independent Oros site from an archive outside the monorepo. */
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { findElements, findTags } from '../lib/built-html.ts';

const root = resolve(import.meta.dirname, '../..');
const source = join(root, 'oros/site');
const tmp = await mkdtemp(join(tmpdir(), 'oros-site-'));
try {
  const archive =
    process.env.OROS_ARCHIVE ??
    execFileSync(process.execPath, ['oros/stage.js', tmp], { cwd: root, encoding: 'utf8' }).trim();
  const packed = resolve(tmp, archive);
  for (const file of ['build.js', 'header.js', 'docs', 'public'])
    await cp(join(source, file), join(tmp, file), { recursive: true });
  await writeFile(join(tmp, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  execFileSync(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      packed,
      '@fontsource-variable/inter@5.3.0',
      '@fontsource-variable/jetbrains-mono@5.3.0',
    ],
    { cwd: tmp, stdio: 'inherit' },
  );
  execFileSync(process.execPath, ['build.js'], { cwd: tmp, stdio: 'inherit' });
  const dist = join(tmp, 'dist');
  const pages: { lang: string; href: string; outline: { id: string }[] }[] = JSON.parse(
    await readFile(join(dist, 'articles.json'), 'utf8'),
  );
  assert.deepEqual(new Set(pages.map((page) => page.lang)), new Set(['en', 'zh']));
  for (const { href, outline } of pages) {
    const html = await readFile(join(dist, href), 'utf8');
    const tags = findTags(html);
    if (href.endsWith('/guide.html'))
      assert.ok(html.includes(`<code>${basename(packed)}</code>`), href);
    if (/\/(index|manual)\.html$/.test(href)) {
      const commands = findElements(html, 'pre').flatMap(({ content }) =>
        content.replace(/<[^>]+>/g, '').split('\n'),
      );
      assert.ok(commands.includes(`npm install -D ./${basename(packed)}`), href);
    }
    const ids = tags.flatMap((tag) => (tag.attributes.has('id') ? [tag.attributes.get('id')] : []));
    assert.equal(new Set(ids).size, ids.length, href);
    assert.equal(tags.filter((tag) => tag.name === 'h1').length, 1, href);
    assert.deepEqual(
      tags
        .filter((tag) => tag.attributes.get('rel') === 'canonical')
        .map((tag) => tag.attributes.get('href')),
      ['https://oros.openelement.org' + href],
    );
    assert.equal(
      tags.filter((tag) => tag.attributes.has('hreflang') && tag.name === 'link').length,
      2,
      href,
    );
    for (const { id } of outline) assert.ok(ids.includes(id), id);
  }
  const target = join(source, 'dist');
  const stage = await mkdtemp(join(source, 'dist-stage-'));
  try {
    await cp(dist, stage, { recursive: true });
    await rm(target, { recursive: true, force: true });
    await rename(stage, target);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  console.log('Oros built its own', pages.length, 'pages at', target);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
