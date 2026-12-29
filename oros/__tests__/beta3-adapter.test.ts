import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createServer } from 'vite';
import { expect, test } from 'vitest';
import { openElement } from '@openelement/router/vite';
import { articleJsx, oros } from '../src/adapter.js';

test('Oros rejects unsafe HTML while preserving text and safe attributes', () => {
  expect(articleJsx('<p class="intro">Hello &amp; world</p>')).toContain('class={"intro"}');
  expect(() => articleJsx('<script>alert(1)</script>')).toThrow('unsafe document element');
});

test.each([
  ['script', '<script>alert(1)</script>'],
  ['style element', '<style>body{display:none}</style>'],
  ['iframe', '<iframe src="https://evil.test"></iframe>'],
  ['object', '<object data="javascript:alert(1)"></object>'],
  ['embed', '<embed src="javascript:alert(1)">'],
  ['base', '<base href="https://evil.test/">'],
  ['meta', '<meta http-equiv="refresh" content="0;url=https://evil.test/">'],
  ['link', '<link rel="stylesheet" href="https://evil.test/x.css">'],
  ['form', '<form action="https://evil.test"><button>go</button></form>'],
  ['svg foreign content', '<svg onload="alert(1)"><circle r="1"></circle></svg>'],
  ['math foreign content', '<math><mtext><img src="x" onerror="alert(1)"></mtext></math>'],
  ['template', '<template shadowrootmode="open"><img src="x"></template>'],
  ['noscript', '<noscript><img src="x" onerror="alert(1)"></noscript>'],
  ['plaintext raw text element', '<plaintext><img src="x" onerror="alert(1)">'],
  ['xmp raw text element', '<xmp><img src="x" onerror="alert(1)"></xmp>'],
  ['noembed raw text element', '<noembed><img src="x" onerror="alert(1)"></noembed>'],
  ['noframes raw text element', '<noframes><img src="x" onerror="alert(1)"></noframes>'],
  ['fencedframe embedding element', '<fencedframe src="https://evil.test/"></fencedframe>'],
  ['bgsound legacy audio element', '<bgsound src="https://evil.test/beacon.wav">'],
  ['isindex legacy form element', '<isindex action="https://evil.test/">'],
  ['listing legacy raw text element', '<listing><img src="x" onerror="alert(1)"></listing>'],
])('Oros articleJsx rejects unsafe document element: %s', (_, html) => {
  expect(() => articleJsx(html)).toThrow(/unsafe document element/);
});

test.each([
  ['onerror attribute', '<img src="x" onerror="alert(1)">'],
  ['onclick attribute', '<div onclick="alert(1)">x</div>'],
  ['mixed-case event attribute', '<div onPointerOver="alert(1)">x</div>'],
  ['srcdoc attribute', '<div srcdoc="<script>alert(1)</script>">x</div>'],
  ['innerhtml attribute', '<div innerhtml="<img src=x onerror=alert(1)>">x</div>'],
])('Oros articleJsx rejects unsafe attribute: %s', (_, html) => {
  expect(() => articleJsx(html)).toThrow(/unsafe document attribute/);
});

test.each([
  ['href javascript', '<a href="javascript:alert(1)">x</a>'],
  ['href entity-encoded javascript', '<a href="javascript&#58;alert(1)">x</a>'],
  ['href colon entity', '<a href="javascript&colon;alert(1)">x</a>'],
  ['href data', '<a href="data:text/html,<script>alert(1)</script>">x</a>'],
  ['href vbscript', '<a href="vbscript:msgbox(1)">x</a>'],
  ['href control obfuscation', '<a href="java\tscript:alert(1)">x</a>'],
  ['img src javascript', '<img src="javascript:alert(1)">'],
  ['img srcset javascript', '<img srcset="javascript:alert(1) 1x">'],
  ['video poster javascript', '<video poster="javascript:alert(1)"></video>'],
  ['button formaction javascript', '<button formaction="javascript:alert(1)">x</button>'],
  ['data attribute javascript', '<div data="javascript:alert(1)">x</div>'],
  ['style url javascript', '<div style="background:url(javascript:alert(1))">x</div>'],
  ['style url remote beacon', '<div style="background:url(https://evil.test/beacon)">x</div>'],
  ['style escaped url', '<div style="background:u\\72l(https://evil.test/beacon)">x</div>'],
  [
    'style image-set remote beacon',
    `<div style="background-image: image-set('https://evil.test/beacon.png' 1x)">x</div>`,
  ],
  [
    'style image-set double-quoted remote beacon',
    `<div style='background-image: image-set("https://evil.test/beacon.png" 1x)'>x</div>`,
  ],
  [
    'style webkit image-set remote beacon',
    `<div style="background: -webkit-image-set('https://evil.test/beacon.png' 1x)">x</div>`,
  ],
  [
    'style image function remote',
    `<div style="background-image: image('https://evil.test/beacon.png')">x</div>`,
  ],
  [
    'style src function remote',
    `<div style="content: src('https://evil.test/beacon.png')">x</div>`,
  ],
  [
    'style cross-fade remote',
    `<div style="background: cross-fade('https://evil.test/beacon.png' 50%, red)">x</div>`,
  ],
  ['style element reference', '<div style="background: element(#secret)">x</div>'],
  ['style vendor element reference', '<div style="background: -moz-element(#secret)">x</div>'],
  ['style paint function', '<div style="background: paint(beacon)">x</div>'],
  ['style attr typed URL', '<div style="background: attr(data-src type(<url>))">x</div>'],
  [
    'style escaped image-set',
    `<div style="background: im\\61ge-set('https://evil.test/beacon.png' 1x)">x</div>`,
  ],
  [
    'style comment-obfuscated image-set',
    `<div style="background: image-/**/set('https://evil.test/beacon.png' 1x)">x</div>`,
  ],
  [
    'style comment inside image-set name',
    `<div style="background: i/**/mage-set('https://evil.test/beacon.png' 1x)">x</div>`,
  ],
  [
    'style quoted comment opener hides url',
    `<div style='font-family:"/*";background-image:url(https://evil.test/beacon.png);font-family:"*/"'>x</div>`,
  ],
  [
    'style single-quoted comment opener hides image-set',
    `<div style="font-family:'/*';background-image:image-set('https://evil.test/beacon.png' 1x);font-family:'*/'">x</div>`,
  ],
  [
    'style quoted comment opener hides var url',
    `<div style='font-family:"/*";background-image:var(--beacon,url(https://evil.test/beacon.png));font-family:"*/"'>x</div>`,
  ],
  [
    'style HTML newline bad-string hides url',
    '<div style="--a:&quot;&#10;;--b:&quot;/*&quot;;background-image:url(https://evil.test/beacon.png);--c:&quot;*/&quot;">x</div>',
  ],
  [
    'style unterminated comment hides url',
    '<div style="color:red;/*;background-image:url(https://evil.test/beacon.png)">x</div>',
  ],
  [
    'style escaped quote followed by quoted comment opener hides url',
    `<div style='font-family:"a\\"/*";background-image:url(https://evil.test/beacon.png);font-family:"*/"'>x</div>`,
  ],
  [
    'style escaped slash before comment opener hides url',
    `<div style="font-family:\\/*;background-image:url(https://evil.test/beacon.png);/* */">x</div>`,
  ],
  [
    'style escaped slash before comment opener hides image-set',
    `<div style="font-family:\\/*;background-image:image-set('https://evil.test/beacon.png' 1x);/* */">x</div>`,
  ],
])('Oros articleJsx rejects unsafe URL/style: %s', (_, html) => {
  expect(() => articleJsx(html)).toThrow(/unsafe (URL|style)/);
});

test('Oros articleJsx keeps legitimate Markdown markup and canonical HTML attribute names', () => {
  const output = articleJsx(
    '<p class="intro">Hello &amp; world</p>' +
      '<a href="/guide/" aria-label="Guide" aria-labelledby="title" data-x="1">x</a>' +
      '<img src="/a.png" srcset="/a.png 1x, /b.png 2x" alt="a" />' +
      '<input type="checkbox" disabled checked />' +
      '<details open><summary>s</summary></details>' +
      '<div tabindex="0" style="color:red">x</div>' +
      '<button formaction="/go">go</button>' +
      '<h2 id="title">Title<a class="heading-anchor" href="#title" aria-label="Link">#</a></h2>',
  );
  for (const expected of [
    'class={"intro"}',
    'href={"/guide/"}',
    'aria-label={"Guide"}',
    'aria-labelledby={"title"}',
    'data-x={"1"}',
    'src={"/a.png"}',
    'srcset={"/a.png 1x, /b.png 2x"}',
    'type={"checkbox"}',
    'disabled={true}',
    'checked={true}',
    'open={true}',
    'tabindex={0}',
    'style={"color:red"}',
    'formaction={"/go"}',
    'id={"title"}',
    'href={"#title"}',
  ]) {
    expect(output).toContain(expected);
  }
  expect(output).not.toContain('httpEquiv');
});

test('Oros articleJsx keeps benign CSS functions and values', () => {
  const output = articleJsx(
    '<div style="color:red; background: linear-gradient(red, blue); width: calc(100% - 1rem); font-family: var(--font); image-rendering: pixelated">x</div>' +
      '<div style="background-image: none; border-image: none">y</div>',
  );
  expect(output).toContain('linear-gradient(red, blue)');
  expect(output).toContain('calc(100% - 1rem)');
  expect(output).toContain('var(--font)');
  expect(output).toContain('image-rendering: pixelated');
  // Quoted comment-looking text is data, not a comment: the safe declaration
  // remains intact while real comments outside strings are still ignored.
  const quoted = articleJsx(
    `<div style='font-family:"/*"; color: red; font-family:"*/"'>x</div>` +
      `<div style="color: /* comment */ blue">y</div>`,
  );
  expect(quoted).toContain('color: red');
  expect(quoted).toContain('color: /* comment */ blue');
});

test('Oros adapter keeps MDX opt-in and fails closed on unsafe MDX elements', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-adapter-mdx-'));
  try {
    await mkdir(join(root, 'content'), { recursive: true });
    await writeFile(
      join(root, 'content/post.mdx'),
      '# Post\n\n<base href="https://evil.test/" />\n',
    );
    const ctx = { root, addWatchFile: () => {} };
    // Default: MDX is not compiled/executed without explicit opt-in.
    await expect(oros({ input: ['content/**/*.mdx'] }).virtualRoutes(ctx as never)).rejects.toThrow(
      'enable mdx only for trusted sources',
    );
    // Explicit opt-in still refuses unsafe document elements from MDX output.
    await expect(
      oros({ input: ['content/**/*.mdx'], mdx: true }).virtualRoutes(ctx as never),
    ).rejects.toThrow(/unsafe document element base/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Oros articleJsx rejects unsafe MDX output after an explicit opt-in', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-mdx-'));
  try {
    await writeFile(
      join(root, 'post.mdx'),
      '# Post\n\n<link rel="stylesheet" href="https://evil.test/x.css" />\n',
    );
    const { buildArticles } = await import('../src/generator.js');
    const articles = await buildArticles([join(root, 'post.mdx')], { mdx: true });
    expect(articles).toHaveLength(1);
    expect(articles[0]!.html).toContain('rel="stylesheet"');
    expect(() => articleJsx(articles[0]!.html)).toThrow(/unsafe document element link/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('normalizeHref receives article path and language and never rewrites code samples', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-normalize-href-'));
  try {
    await writeFile(
      join(root, 'post.md'),
      '# Post\n\nSee [the guide](/guide) and `[inline code](/inline)`.\n\n```ts\nconst link = "[sample](/sample)";\n```\n',
    );
    await writeFile(join(root, 'post.zh.md'), '# 文章\n\n查看[指南](/guide)。\n');
    const calls: [string, { path: string; lang: string }][] = [];
    const { buildArticles } = await import('../src/generator.js');
    const articles = await buildArticles([join(root, 'post*.md')], {
      highlight: (_code, _language, escaped) => escaped,
      language: (path) => (path.endsWith('.zh') ? 'zh' : 'en'),
      normalizeHref: (href, context) => {
        calls.push([href, context]);
        return '/mapped' + href;
      },
    });
    expect(calls).toContainEqual(['/guide', { path: '/post', lang: 'en' }]);
    expect(calls).toContainEqual(['/guide', { path: '/post.zh', lang: 'zh' }]);
    const en = articles.find((article) => article.lang === 'en')!;
    expect(en.html).toContain('href="/mapped/guide"');
    expect(en.html).not.toContain('/mapped/inline');
    expect(en.html).not.toContain('/mapped/sample');
    expect(calls).toHaveLength(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Oros public adapter serves and builds bilingual content through Router', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-adapter-'));
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    await mkdir(join(root, 'content/en'), { recursive: true });
    await mkdir(join(root, 'content/zh'), { recursive: true });
    await mkdir(join(root, 'app/routes'), { recursive: true });
    await writeFile(join(root, 'content/en/start.md'), '# Start\n\nWelcome to OpenElement.\n');
    await writeFile(join(root, 'content/zh/start.md'), '# 开始\n\n欢迎使用 OpenElement。\n');
    await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
    const config = () => ({
      configFile: false as const,
      root,
      logLevel: 'silent' as const,
      plugins: [
        openElement({
          layout: false,
          tailwind: false,
          adapters: [oros({ input: ['content/**/*.md'], origin: 'https://example.test' })],
        }),
      ],
    });
    server = await createServer({ ...config(), server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing server address');
    const response = await fetch('http://127.0.0.1:' + address.port + '/en/start');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Welcome to OpenElement');
    await server.close();
    server = undefined;
    await build(config());
    expect(await readFile(join(root, 'dist-public/en/start/index.html'), 'utf8')).toContain(
      'Welcome to OpenElement',
    );
    expect(await readFile(join(root, 'dist-public/zh/start/index.html'), 'utf8')).toContain(
      '欢迎使用',
    );
    expect(await readFile(join(root, 'dist-public/sitemap.xml'), 'utf8')).toContain(
      'https://example.test/zh/start',
    );
  } finally {
    await server?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
