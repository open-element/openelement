/** Bootstrap the independent Oros site from an archive outside the monorepo. */
import {
  installPacked,
  type PackedAppTarball,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import oros from '../../oros/package.json' with { type: 'json' };
import { cp, glob, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { findElements, findTags, highlightedCodeText } from '../lib/built-html.ts';

const root = resolve(import.meta.dirname, '../..');
const source = join(root, 'oros-site');
const tmp = await mkdtemp(join(tmpdir(), 'oros-site-'));
try {
  const archive =
    process.env.OROS_ARCHIVE ??
    execFileSync(process.execPath, ['oros/scripts/stage.js', tmp], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  const packed = resolve(tmp, archive);
  for (const file of ['header.tsx', 'oros.config.js', 'docs', 'public', 'theme.css'])
    await cp(join(source, file), join(tmp, file), { recursive: true });
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  manifest.devDependencies['@openelement/oros'] = 'file:' + packed;
  // The official header consumes UI's CSS. Ordinary Oros projects need no UI package.
  const framework: PackedAppTarball[] = process.argv.includes('--framework-candidate')
    ? await resolvePackedAppTarballs([
        '@openelement/compiler',
        '@openelement/element',
        '@openelement/protocol',
        '@openelement/ui',
      ])
    : [];
  if (framework.length) {
    const specs = packedFileSpecs(framework);
    for (const name of Object.keys(manifest.devDependencies)) {
      if (specs[name]) manifest.devDependencies[name] = specs[name];
    }
    manifest.overrides = { ...manifest.overrides, ...specs };
  } else {
    const archive = execFileSync('pnpm', ['pack', '--pack-destination', tmp, '--json'], {
      cwd: join(root, 'packages/ui'),
      encoding: 'utf8',
    });
    const ui = { name: '@openelement/ui', path: resolve(tmp, JSON.parse(archive).filename) };
    framework.push(ui);
    manifest.devDependencies[ui.name] = 'file:' + ui.path;
  }
  await writeFile(join(tmp, 'package.json'), JSON.stringify(manifest));
  await installPacked(tmp, [
    ...framework,
    { name: oros.name, version: oros.version, path: packed },
  ]);
  for (const view of ['shell', 'reference-view']) {
    const dist = join(tmp, 'node_modules/@openelement/oros/dist');
    const matches: string[] = [];
    for await (const file of glob('**/' + view + '.js', { cwd: dist })) matches.push(file);
    assert.equal(matches.length, 1, view);
    const compiled = join(dist, matches[0]);
    assert.match(await readFile(compiled, 'utf8'), /from ['"]@openelement\/element\/server['"]/);
  }
  execFileSync('npm', ['run', 'build'], { cwd: tmp, stdio: 'inherit' });
  const dist = join(tmp, 'dist');
  const css = await readFile(join(dist, 'oros.css'), 'utf8');
  assert.match(css, /\.oe-header-identity/);
  assert.doesNotMatch(css, /@(?:apply|theme|reference|import)\b/);
  const pages: { lang: string; href: string; outline: { id: string }[] }[] = JSON.parse(
    await readFile(join(dist, 'articles.json'), 'utf8'),
  );
  assert.deepEqual(new Set(pages.map((page) => page.lang)), new Set(['en', 'zh']));
  for (const lang of ['en', 'zh']) {
    const prefix = lang === 'zh' ? '/zh/' : '/';
    assert.deepEqual(
      pages.filter((page) => page.lang === lang).map((page) => page.href),
      ['index', 'start', 'guide', 'customize', 'deploy', 'manual', 'reference', 'source'].map(
        (name) => prefix + name + '.html',
      ),
    );
  }
  assert.match(
    await readFile(join(dist, 'robots.txt'), 'utf8'),
    /^Sitemap: https:\/\/oros\.openelement\.org\/sitemap\.xml$/m,
  );
  const sitemap = await readFile(join(dist, 'sitemap.xml'), 'utf8');
  const roots = findElements(sitemap, 'urlset');
  assert.equal(roots.length, 1);
  assert.equal(roots[0]!.attributes.get('xmlns'), 'http://www.sitemaps.org/schemas/sitemap/0.9');
  const canonicals = new Set<string>();
  for (const { content } of findElements(roots[0]!.content, 'url')) {
    const entries = findElements(content, 'loc');
    assert.equal(entries.length, 1);
    const location = entries[0]!.content;
    assert.ok(!canonicals.has(location), location);
    canonicals.add(location);
  }
  for (const { href, outline } of pages) {
    const html = await readFile(join(dist, href), 'utf8');
    const tags = findTags(html);
    const descriptions = tags.filter(
      (tag) => tag.name === 'meta' && tag.attributes.get('name') === 'description',
    );
    assert.equal(descriptions.length, 1, href);
    assert.ok(descriptions[0]!.attributes.get('content')?.trim(), href);
    assert.ok(
      tags.some(
        (tag) =>
          tag.name === 'link' &&
          tag.attributes.get('rel') === 'icon' &&
          tag.attributes.get('href') === '/mark.svg',
      ),
    );
    const commands = findElements(html, 'pre').flatMap(({ content }) =>
      highlightedCodeText(content).split('\n'),
    );
    if (href.endsWith('/index.html')) {
      assert.match(html, /class="oros-home"/);
      assert.doesNotMatch(html, /class="oros-(neighbors|outline)"/);
    }
    if (href.endsWith('/start.html')) {
      assert.deepEqual(commands.slice(0, 3), [
        'npm create @openelement@latest my-docs -- --template oros',
        'cd my-docs',
        'npm run dev',
      ]);
      assert.ok(commands.includes('npm install -D @openelement/oros'), href);
    }
    if (href.endsWith('/manual.html')) assert.ok(commands.includes('npx oros manual'), href);
    if (href.endsWith('/source.html')) {
      assert.ok(html.includes(`<code>${basename(packed)}</code>`), href);
      assert.deepEqual(commands.slice(0, 3), [
        'node oros/scripts/stage.js .',
        `npm install -D ./${basename(packed)}`,
        'npx oros --help',
      ]);
    }
    const ids = tags.flatMap((tag) => (tag.attributes.has('id') ? [tag.attributes.get('id')] : []));
    assert.equal(new Set(ids).size, ids.length, href);
    assert.equal(tags.filter((tag) => tag.name === 'h1').length, 1, href);
    const path = href.slice(href.lastIndexOf('/') + 1, -'.html'.length);
    const slug = path === 'index' ? '' : path;
    const root = 'https://oros.openelement.org/';
    const canonical = root + (href.startsWith('/zh/') ? 'zh/' : '') + slug;
    assert.deepEqual(
      tags
        .filter((tag) => tag.attributes.get('rel') === 'canonical')
        .map((tag) => tag.attributes.get('href')),
      [canonical],
    );
    assert.ok(canonicals.delete(canonical), href);
    const alternates = tags.filter((tag) => tag.attributes.has('hreflang') && tag.name === 'link');
    assert.equal(alternates.length, 2, href);
    assert.deepEqual(
      Object.fromEntries(
        alternates.map(({ attributes }) => [attributes.get('hreflang'), attributes.get('href')]),
      ),
      { en: root + slug, zh: root + 'zh/' + slug },
    );
    for (const { id } of outline) assert.ok(ids.includes(id), id);
  }
  assert.equal(canonicals.size, 0);
  for (const lang of ['ar-EG', 'en', 'zh']) {
    await writeFile(
      join(tmp, lang + '.md'),
      `---\nlang: ${lang}\ntranslationKey: start\n---\n\n# دليل\n\n## مثال\n`,
    );
  }
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { buildSite } from '@openelement/oros/generator';
       await buildSite({ input: ['ar-EG.md', 'en.md', 'zh.md'], title: 'Long <tag> brand '.repeat(20), output: 'rtl', origin: 'https://example.org', labels: {
         ar: { pages: 'وثائق <tag>' }, 'ar-EG': { copy: 'نسخ "><img>' }
       } });`,
    ],
    { cwd: tmp },
  );
  const rtl = await readFile(join(tmp, 'rtl/ar-EG.html'), 'utf8');
  assert.equal(
    findTags(rtl)
      .find((tag) => tag.attributes.get('rel') === 'canonical')
      ?.attributes.get('href'),
    'https://example.org/ar-EG.html',
  );
  assert.equal(findElements(rtl, 'html')[0]?.attributes.get('dir'), 'rtl');
  assert.match(rtl, /class="oros-brand"/);
  assert.match(rtl, /<details class="oros-languages">/);
  assert.ok(rtl.includes('وثائق &lt;tag&gt;') && rtl.includes('نسخ '));
  assert.ok(rtl.includes('On this page') && rtl.includes('Copy manually'));
  assert.doesNotMatch(rtl, /<(?:img|tag)>/);
  if (process.argv[2]) await cp(join(tmp, 'rtl'), process.argv[2], { recursive: true });
  const target = join(source, 'dist');
  const stage = await mkdtemp(join(source, 'dist-stage-'));
  try {
    await cp(dist, stage, { recursive: true });
    await rm(target, { recursive: true, force: true });
    await rename(stage, target);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { indexSite } from '@openelement/oros/generator'; await indexSite('dist');",
    ],
    { cwd: tmp },
  );
  for (const ext of ['css', 'js'])
    assert.ok((await readFile(join(dist, 'pagefind/pagefind-component-ui.' + ext))).length);
  console.log('Oros built its own', pages.length, 'pages at', target);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
