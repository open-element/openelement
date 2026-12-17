import { CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import { setTimeout as pause } from 'node:timers/promises';
import { startConsumerProcess } from './consumer-process-tree.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { verifyManual } from './pack-surface-scan.ts';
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
  return execFileSync('npm', [...CONSUMER_NPM_FLAGS, ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

try {
  await mkdir(join(author, 'docs/zh'), { recursive: true });
  await mkdir(reader);
  await mkdir(join(author, 'public'));
  await writeFile(join(author, 'public/old.txt'), 'first');
  const archive =
    process.env.OROS_ARCHIVE ??
    execFileSync(process.execPath, [join(product, 'scripts/stage.js'), root], {
      cwd: resolve(product, '..'),
      encoding: 'utf8',
    }).trim();
  const manifest = {
    name: 'acme-counter',
    version: '2.3.4',
    type: 'module',
    exports: { '.': './index.js', './agent-docs.json': './agent-docs.json' },
    files: ['index.js', 'agent-docs', 'agent-docs.json'],
  };
  await writeFile(join(author, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(author, 'index.js'), 'export const count = n => n + 1;');
  npm(author, 'install', '-D', resolve(root, archive));
  const installed = JSON.parse(await readFile(join(author, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(installed.devDependencies), ['@openelement/oros']);
  verifyManual((path) =>
    readFileSync(join(author, 'node_modules/@openelement/oros', path), 'utf8'),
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
[Root](/next.md?view=all)
[Clamped](../../next.md?mode=full)
[Details](${dir ? '../' : './'}more.guide.md?format=full#details)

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
  await writeFile(join(author, 'docs/more.guide.md'), 'Intro[^1].\n\n## Details\n\n[^1]: Context.');
  for (const command of ['build', 'manual'])
    npm(author, 'exec', '--offline', '--', 'oros', command);
  await readFile(join(author, 'dist/start.html'));
  await readFile(join(author, 'dist/agent-docs/start.json'));
  // Scaffold beside the existing docs. Re-running init must preserve edits.
  const starter = join(author, 'starter');
  await mkdir(starter);
  const productDir = join(author, 'node_modules/@openelement/oros');
  const { bin } = JSON.parse(await readFile(join(productDir, 'package.json'), 'utf8'));
  const cli = (command: string) =>
    execFileSync(process.execPath, [join(productDir, bin.oros), command], {
      cwd: starter,
      stdio: 'pipe',
      encoding: 'utf8',
    });
  cli('init');
  const config = join(starter, 'oros.config.mjs');
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace("base: '/'", "base: '/library/'"),
  );
  assert.throws(() => cli('init'));
  cli('build');
  const css = await readFile(join(starter, 'dist/oros.css'), 'utf8');
  assert.match(css, /position:sticky/);
  assert.doesNotMatch(css, /@(?:apply|theme|reference|import)\b/);
  const first = await readFile(join(starter, 'dist/index.html'), 'utf8');
  assert.ok(
    first.includes('href="/library/zh/index.html"') && first.includes('src="/library/oros.js"'),
  );
  assert.ok((await readFile(join(starter, 'dist/api.html'), 'utf8')).includes('class="shiki'));
  await readFile(join(starter, 'dist/pagefind/pagefind-entry.json'));
  const searchDir = join(starter, 'dist/pagefind');
  await writeFile(join(searchDir, 'custom.txt'), 'keep');
  const landing = join(starter, 'docs/index.md');
  const original = await readFile(landing, 'utf8');
  await writeFile(landing, original.replace('---', '---\nlayout: home'));
  await writeFile(config, 'export default {search:false};');
  cli('build');
  const home = await readFile(join(starter, 'dist/index.html'), 'utf8');
  assert.match(home, /class="oros-home"/);
  assert.doesNotMatch(home, /class="oros-(neighbors|outline)"/);
  await writeFile(landing, original);
  await assert.rejects(readFile(join(searchDir, 'pagefind-entry.json')), { code: 'ENOENT' });
  assert.equal(await readFile(join(searchDir, 'custom.txt'), 'utf8'), 'keep');
  await mkdir(join(starter, 'assets'));
  await writeFile(join(starter, 'assets/ẞ.html'), 'Authored');
  await writeFile(join(starter, 'docs/ß.md'), '# Guide');
  await writeFile(config, "export default {assets:'assets',search:false};");
  assert.throws(() => cli('build'), { stderr: /conflicting output names/ });
  await assert.rejects(readFile(join(starter, 'dist/ß.html')), { code: 'ENOENT' });
  await rm(join(starter, 'docs/ß.md'));
  const intro = join(starter, 'docs/index.md');
  const starterGuide = join(starter, 'docs/guide.md');
  const before = await readFile(starterGuide, 'utf8');
  await rename(intro, join(starter, 'docs/INDEX.md'));
  assert.throws(() => cli('build'), { stderr: /unknown target/ });
  await writeFile(starterGuide, before.replace('./index.md', './INDEX.md'));
  assert.throws(() => cli('build'), { stderr: /conflicting output names/ });
  await readFile(join(starter, 'dist/index.html'));
  await rename(join(starter, 'docs/INDEX.md'), intro);
  await writeFile(starterGuide, before);
  await writeFile(join(starter, 'package.json'), JSON.stringify(manifest));
  await writeFile(
    join(starter, 'docs/badge.tsx'),
    'export const Badge = ({n}) => <strong className="badge">Count {n}</strong>',
  );
  await writeFile(join(starter, 'docs/message.txt'), 'Content token');
  await writeFile(join(starter, 'partial.mdx'), '---\ntitle: Partial\n---\n<Label />');
  await writeFile(
    join(starter, 'docs/demo.mdx'),
    `---
lang: zh
---
import {Badge} from './badge.tsx'
import Partial from '../partial.mdx'
import {readFileSync} from 'node:fs'

export const count = 4

# Demo

<Badge n={count+1} />

<Partial />

## Heading token

<aside id="detail">{readFileSync(new URL('./message.txt', import.meta.url), 'utf8')}</aside>

| Link |
| --- |
| [Jump](#detail) |

[Note](./note.mdoc#custom)`,
  );
  assert.throws(() => cli('build'), { stderr: /enable mdx only for trusted sources/ });
  await writeFile(
    config,
    `export default {transformText:s=>s.replaceAll('token','updated'),mdx:{components:{Label:()=> 'Nested label'}},
    markdoc:{tags:{note:{render:'aside'}},variables:{subject:'World'}}}`,
  );
  const note = join(starter, 'docs/note.mdoc');
  await writeFile(note, '# Help\n\n{% missing /%}');
  assert.throws(() => cli('build'), { stderr: /tag-undefined/ });
  await writeFile(note, '# Help {% #custom %}\n\n{% note %}\nHello {% $subject %}\n{% /note %}');
  const conflict = join(starter, 'docs/conflict.mdx');
  await writeFile(conflict, '# Conflict\n\n<aside id="oros-content">Duplicate</aside>');
  assert.throws(() => cli('build'), { stderr: /duplicate #oros-content/ });
  await rm(conflict);
  cli('build');
  cli('manual');
  const demo = await readFile(join(starter, 'dist/demo.html'), 'utf8');
  assert.match(demo, /<html lang="zh"/);
  assert.match(demo, /<strong class="badge">Count 5<\/strong>/);
  assert.match(demo, /Nested label/);
  assert.match(demo, /<table[^>]*>.*href="#detail"/s);
  assert.match(demo, /<aside id="detail">Content updated<\/aside>/);
  assert.match(demo, /<h2[^>]*>Heading updated<\/h2>/);
  assert.match(demo, /<a [^>]*>Heading updated<\/a>/);
  assert.match(demo, /href="[.]\/note.html#custom"/);
  assert.match(
    await readFile(join(starter, 'dist/note.html'), 'utf8'),
    /<aside>.*Hello World.*<\/aside>/s,
  );
  assert.match(await readFile(join(starter, 'dist/agent-docs/demo.json'), 'utf8'), /Count 5/);
  await rename(join(starter, 'docs'), join(starter, 'guide'));
  await writeFile(
    config,
    (await readFile(config, 'utf8')).replace(
      'export default {',
      "export default {input:['guide/**/*.{md,mdoc,mdx}'],base:'/lib/',search:false,",
    ),
  );
  {
    await using dev = await startConsumerProcess(
      process.execPath,
      [join(productDir, bin.oros), 'dev'],
      { cwd: starter },
    );
    const until = async (ready: () => boolean | Promise<boolean>) => {
      const deadline = Date.now() + 30000;
      while (dev.exit === undefined && Date.now() < deadline) {
        if (await ready()) return;
        await pause(150);
      }
      assert.fail(dev.output());
    };
    const url = () => /Oros dev (http:\/\/\S+)/.exec(dev.output())?.[1];
    await until(() => !!url());
    const base = url()!;
    assert.equal((await fetch(base + 'oros.js')).status, 200);
    const badge = join(starter, 'guide/badge.tsx');
    await writeFile(badge, (await readFile(badge, 'utf8')).replace('Count {n}', 'Updated {n}'));
    await until(async () => (await (await fetch(base + 'demo.html')).text()).includes('Updated 5'));
    const extra = join(starter, 'guide/more.md');
    const has = async (text: string) => (await (await fetch(base)).text()).includes(text);
    await writeFile(extra, '# Another');
    await until(() => has('Another'));
    await writeFile(extra, '# Another\n\n<bad>');
    await until(() => dev.output().includes('Command failed'));
    await writeFile(extra, '# Recovered');
    await until(() => has('Recovered'));
    await rm(extra);
    await until(async () => !(await has('Recovered')) && (await has('Counter')));
  }
  // An existing Doc Kit project can also compose the targets with JSON.
  npm(author, 'install', '-D', '@doc-kit/cli@1.1.3', '@doc-kit/core@1.4.1');
  const generate = (output = 'dist') =>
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
        output,
      ],
      { cwd: author, stdio: 'pipe', encoding: 'utf8' },
    );
  const guide = resolve(product, '../www/content/docs/guide');
  // Use the real translated article even when its public route changes.
  const source = readdirSync(guide).find(
    (file) =>
      file.endsWith('.zh.md') && readFileSync(join(guide, file), 'utf8').includes('## token 先行'),
  );
  assert.ok(source);
  const slug = source.slice(0, -'.zh.md'.length);
  for (const suffix of ['', '.zh']) {
    const file = slug + suffix + '.md';
    await writeFile(join(author, 'docs', file), await readFile(join(guide, file)));
  }
  await writeFile(
    join(author, 'build.mjs'),
    `
    import {buildSite} from '@openelement/oros/generator';
    import {renderApiReference, renderDiagnostics} from '@openelement/oros/reference';
    import assert from 'node:assert/strict';
    const api = renderApiReference([{id:'tiny', name:'tiny', subpaths:[{label:'root', exports:[
      {anchor:'api-tiny-read',name:'read',signature:'read(): string',summary:'Read a value.'}
    ]}]}]);
    assert.ok(api.includes('id="api-tiny-read"') && api.includes('Read a value.'), api);
    const diagnostic = renderDiagnostics([{code:'T001',message:'Read failed.',nextStep:'Check the path.',guide:{href:'/help',label:'Help'}}]);
    assert.ok(diagnostic.includes('Check the path.') && diagnostic.includes('href="/help"'), diagnostic);
    await buildSite({output: 'preview', assets:'public', search: true, base: '/library/', language: path => path.endsWith('.zh') ? 'zh' : 'en'});
  `,
  );
  for (const label of ['Count', 'Current count']) {
    await writeFile(
      join(author, 'docs/counter.md'),
      '# Counter\n\n## `value`\n\n' + label + '\n\n```html\n<acme-counter></acme-counter>\n```',
    );
    generate();
    execFileSync(process.execPath, ['build.mjs'], { cwd: author });
    for (const output of ['dist', 'preview']) {
      const html = await readFile(join(author, output, 'counter.html'), 'utf8');
      assert.ok(
        html.includes(label) &&
          html.includes('<code>value</code>') &&
          html.includes('&#x3C;acme-counter>'),
        html,
      );
      const guideHtml = await readFile(join(author, output, slug + '.zh.html'), 'utf8');
      assert.ok(
        guideHtml.includes('id="token-先行"') && guideHtml.includes('用 token 换主题'),
        guideHtml,
      );
    }
    const index = JSON.parse(await readFile(join(author, 'preview/articles.json'), 'utf8'));
    assert.ok(
      index.some(
        (item: { href: string; lang: string }) =>
          item.href === '/library/' + slug + '.zh.html' && item.lang === 'zh',
      ),
    );
    const search = JSON.parse(
      await readFile(join(author, 'preview/pagefind/pagefind-entry.json'), 'utf8'),
    );
    assert.deepEqual(Object.keys(search.languages), ['en', 'zh']);
    const reference = JSON.parse(
      await readFile(join(author, 'dist/agent-docs/counter.json'), 'utf8'),
    );
    assert.equal(reference[1].anchor, 'value');
    assert.ok(reference[1].markdown.includes(label));
  }
  const more = await readFile(join(author, 'dist/more.guide.html'), 'utf8');
  assert.match(more, /Intro[\s\S]*id="details"[\s\S]*Context/);
  for (const id of ['user-content-fn-1', 'user-content-fnref-1']) {
    assert.ok(more.includes(`href="#${id}"`) && more.includes(`id="${id}"`), id);
  }
  const html = await readFile(join(author, 'dist/zh/start.html'), 'utf8');
  for (const value of [
    'lang="zh"',
    '欢迎',
    'href="../next.html"',
    'href="../next.html?view=all"',
    'href="../next.html?mode=full"',
    'href="../more.guide.html?format=full#details"',
    'id="show-1"',
  ])
    assert.ok(html.includes(value), value);
  await rename(join(author, 'docs/counter.md'), join(author, 'docs/renamed.md'));
  await rename(join(author, 'public/old.txt'), join(author, 'public/current.txt'));
  await writeFile(join(author, 'dist/agent-docs/keep.json'), '{}');
  await writeFile(join(author, 'preview/keep.html'), 'custom');
  generate();
  execFileSync(process.execPath, ['build.mjs'], { cwd: author });
  for (const file of [
    'dist/counter.html',
    'dist/agent-docs/counter.json',
    'preview/old.txt',
    'preview/counter.html',
  ])
    await assert.rejects(readFile(join(author, file)), { code: 'ENOENT' });
  assert.equal(await readFile(join(author, 'dist/agent-docs/keep.json'), 'utf8'), '{}');
  await rm(join(author, 'dist/agent-docs/keep.json'));
  assert.equal(await readFile(join(author, 'preview/keep.html'), 'utf8'), 'custom');
  assert.equal(await readFile(join(author, 'preview/current.txt'), 'utf8'), 'first');
  await readFile(join(author, 'dist/agent-docs/renamed.json'));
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
    import { readdirSync, readFileSync } from 'node:fs';
    import assert from 'node:assert/strict';
    const url = import.meta.resolve('acme-counter/agent-docs.json');
    const read = file => {
      const target = new URL(file, url);
      assert.ok(target.href.startsWith(new URL('./', url).href));
      return JSON.parse(readFileSync(target));
    };
    const index = read(url);
    assert.equal(index.version, '2.3.4');
    assert.equal(index.name, 'acme-counter');
    const page = read(index.tasks.find(t => t.lang === 'en' && t.file.endsWith('/start.json')).file);
    assert.ok(page[0].markdown.includes('./more.guide.json?format=full#details'));
    const details = read('agent-docs/more.guide.json');
    assert.match(details[0].markdown, /Intro/);
    assert.equal(details[1].anchor, 'details');
    assert.equal(page[2].anchor, 'show-1');
    assert.match(page[1].markdown, /import [{] count [}] from 'acme-counter'/);
    assert.equal((await import(index.name)).count(2), 3);
    assert.throws(() => import.meta.resolve('@openelement/oros/manual'));
    assert.throws(() => import.meta.resolve('@doc-kit/core'));
  `,
    ],
    { cwd: reader },
  );
  for (const [source, reason] of [
    ['## Offline task — Invalid\n\n- Symbols: `count`', /exactly one of/],
    ['# One\n\n# Two', /multiple level-one headings/],
    ['<h2 id="a" id=b>Duplicate</h2>', /raw HTML/],
    ['[Unsafe](javascript:alert%281%29)', /unsupported URL/],
    ['[Broken](missing.md?x=1#part)', /unknown target/],
    ['![Lost][icon]\n\n[icon]: ./icon.png', /inline image URL/],
    ['---\npath: /next\n---\n# Other', /conflicting document identity/],
  ] as const) {
    await writeFile(join(author, 'docs/bad.md'), source);
    assert.throws(generate, { stdout: reason });
  }
  await writeFile(join(author, 'docs/bad.md'), '# New');
  await writeFile(join(author, 'docs/ſ.md'), '# Long s');
  // A failing generator can interrupt the other Doc Kit targets mid-write.
  // Give each conflict its own output so partial manual records cannot mask it.
  for (const dir of ['unicode', 'alias', 'custom']) await mkdir(join(author, dir));
  const existing = join(author, 'unicode/S.html');
  await writeFile(existing, 'original');
  assert.throws(() => generate('unicode'), { stdout: /conflicting output names/ });
  assert.equal(await readFile(existing, 'utf8'), 'original');
  await rm(join(author, 'docs/ſ.md'));
  const alias = join(author, 'alias/BAD.html');
  await writeFile(alias, 'untouched');
  assert.throws(() => generate('alias'), { stdout: /conflicting output names/ });
  assert.equal(await readFile(alias, 'utf8'), 'untouched');
  await rm(alias);
  await writeFile(join(author, 'custom/bad.html'), 'custom');
  assert.throws(() => generate('custom'), { stdout: /conflicting output/ });
  assert.equal(await readFile(join(author, 'custom/bad.html'), 'utf8'), 'custom');
  console.log(`Oros: ${archive} generated translated HTML and an offline manual for ${library}`);
} finally {
  await rm(root, { recursive: true, force: true });
}
