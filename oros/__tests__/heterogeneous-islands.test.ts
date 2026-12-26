import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { collectUsedIslands, stripDeclarativeShadowDom, validateIslands } from '../src/islands.ts';
import { metadata } from '../src/content/core.js';
import { writeManual } from '../src/manual.js';
import { buildOros } from '../scripts/build.js';

const orosRoot = join(import.meta.dirname, '..');

beforeAll(async () => {
  if (!existsSync(join(orosRoot, 'dist', 'generator.js'))) {
    await buildOros(orosRoot);
  }
}, 60_000);

test('validateIslands enforces custom element tag grammar and asset path safety', () => {
  expect(() => validateIslands([{ tag: 'div' }])).toThrow('invalid custom element');
  expect(() => validateIslands([{ tag: 'wa-badge' }, { tag: 'wa-badge' }])).toThrow('duplicate');
  expect(() => validateIslands([{ tag: 'wa-badge', script: 'https://evil.example/x.js' }])).toThrow(
    'invalid script path',
  );
  expect(() => validateIslands([{ tag: 'wa-badge', stylesheet: '../escape.css' }])).toThrow(
    'invalid stylesheet path',
  );
  expect(
    validateIslands([
      {
        tag: 'wa-callout',
        stylesheet: '/wa-callout.css',
        script: '/islands/wa-callout.js',
      },
    ]),
  ).toHaveLength(1);
});

test('collectUsedIslands matches only tags actually present in page HTML', () => {
  const islands = [
    { tag: 'wa-callout', stylesheet: '/wa-callout.css' },
    { tag: 'open-counter', script: '/islands/open-counter.js' },
  ];
  expect(collectUsedIslands('<main><p>Plain 0-JS page</p></main>', islands)).toEqual([]);
  expect(
    collectUsedIslands('<main><wa-callout variant="brand">Note</wa-callout></main>', islands).map(
      (item) => item.tag,
    ),
  ).toEqual(['wa-callout']);
});

test('stripDeclarativeShadowDom removes DSD templates while preserving Light DOM text', () => {
  const tree = {
    type: 'root',
    children: [
      {
        type: 'element',
        tagName: 'wa-callout',
        properties: { variant: 'brand' },
        children: [
          {
            type: 'element',
            tagName: 'template',
            properties: { shadowrootmode: 'open' },
            children: [{ type: 'text', value: 'SHADOW NOISE' }],
          },
          { type: 'text', value: 'Readable callout text' },
        ],
      },
    ],
  };
  const stripped = stripDeclarativeShadowDom(tree);
  expect(JSON.stringify(stripped)).not.toContain('SHADOW NOISE');
  expect(JSON.stringify(stripped)).toContain('Readable callout text');
});

test('native React-free MDX + Markdoc DSD islands inject assets per-page and stay clean in oros manual', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-hetero-'));
  try {
    const docsDir = join(root, 'docs');
    const outDir = join(root, 'dist');
    const manualDir = join(root, 'manual');
    const assetsDir = join(root, 'assets');
    await mkdir(docsDir, { recursive: true });
    await mkdir(assetsDir, { recursive: true });
    await writeFile(join(assetsDir, 'wa-callout.css'), ':host { display: block; }\n');
    await writeFile(join(assetsDir, 'my-counter.js'), 'export const hydrated = true;\n');

    // Page 1: plain 0-JS Markdown — must receive ZERO island CSS/JS.
    await writeFile(
      join(docsDir, 'plain.md'),
      [
        '---',
        'title: Plain Guide',
        'order: 1',
        '---',
        '',
        '# Plain Guide',
        '',
        'Pure HTML page.',
      ].join('\n'),
    );

    // Page 2: React-free native MDX with custom element islands (DSD SSR + client script).
    await writeFile(
      join(docsDir, 'interactive.mdx'),
      [
        '---',
        'title: Interactive Guide',
        'order: 2',
        '---',
        '',
        '# Interactive Guide',
        '',
        '<wa-callout variant="brand">Server-rendered callout copy.</wa-callout>',
        '',
        '<my-counter start="3">Count: 3</my-counter>',
      ].join('\n'),
    );

    const islands = [
      {
        tag: 'wa-callout',
        stylesheet: '/wa-callout.css',
        render: (attrs: Record<string, string>, innerHtml: string) =>
          `<wa-callout variant="${attrs.variant ?? 'neutral'}"><template shadowrootmode="open"><link rel="stylesheet" href="/wa-callout.css"><slot></slot></template>${innerHtml}</wa-callout>`,
      },
      {
        tag: 'my-counter',
        script: '/my-counter.js',
        render: (attrs: Record<string, string>, innerHtml: string) =>
          `<my-counter start="${attrs.start ?? '0'}"><template shadowrootmode="open"><button><slot></slot></button></template>${innerHtml}</my-counter>`,
      },
    ];

    // Page 3: Markdoc with admitted custom element + undeclared custom element (sanitized out).
    await writeFile(
      join(docsDir, 'markdoc.mdoc'),
      [
        '---',
        'title: Markdoc Guide',
        'order: 3',
        '---',
        '',
        '# Markdoc Guide',
        '',
        '{% callout variant="brand" %}',
        'Markdoc DSD callout.',
        '{% /callout %}',
        '',
        '{% evil /%}',
      ].join('\n'),
    );

    const markdoc = {
      tags: {
        callout: {
          render: 'wa-callout',
          attributes: { variant: { type: String } },
        },
        evil: {
          render: 'x-undeclared',
        },
      },
    };

    const input = [join(docsDir, '**/*.{md,mdx,mdoc}')];
    const { buildSite } = await import('../dist/generator.js');
    await buildSite({
      input,
      output: outDir,
      assets: assetsDir,
      mdx: true,
      markdoc,
      islands,
    });

    const plainHtml = await readFile(join(outDir, 'plain.html'), 'utf8');
    const interactiveHtml = await readFile(join(outDir, 'interactive.html'), 'utf8');
    const markdocHtml = await readFile(join(outDir, 'markdoc.html'), 'utf8');

    // Zero-JS conservation: plain page has NO island stylesheet or island script.
    expect(plainHtml).not.toContain('/wa-callout.css');
    expect(plainHtml).not.toContain('/my-counter.js');
    expect(plainHtml).not.toContain('<template data-copy>');

    // Interactive MDX page has DSD SSR output + per-page linked CSS and module script.
    expect(interactiveHtml).toContain('<template shadowrootmode="open">');
    expect(interactiveHtml).toContain('Server-rendered callout copy.');
    expect(interactiveHtml).toContain('href="/wa-callout.css"');
    expect(interactiveHtml).toContain('src="/my-counter.js"');

    // Markdoc page expands admitted <wa-callout> DSD + links CSS, while stripping undeclared <x-undeclared> and omitting unused /my-counter.js.
    expect(markdocHtml).toContain('<template shadowrootmode="open">');
    expect(markdocHtml).toContain('Markdoc DSD callout.');
    expect(markdocHtml).toContain('href="/wa-callout.css"');
    expect(markdocHtml).not.toContain('src="/my-counter.js"');
    expect(markdocHtml).not.toContain('x-undeclared');

    // Offline manual (`agent-docs.json`) preserves readable Light DOM without DSD template noise.
    const entries = await metadata(input, { mdx: true, markdoc, islands });
    const index = await writeManual(
      entries,
      { name: '@example/hetero-docs', version: '1.0.0' },
      manualDir,
    );
    const task = index.tasks.find((item: { title: string }) => item.title === 'Interactive Guide');
    expect(task).toBeDefined();
    const record = JSON.parse(await readFile(join(manualDir, task.file), 'utf8'));
    const md = record.map((item: { markdown: string }) => item.markdown).join('\n');
    expect(md).toContain('Server-rendered callout copy.');
    expect(md).toContain('Count: 3');
    expect(md).not.toContain('shadowrootmode');

    const mdocTask = index.tasks.find((item: { title: string }) => item.title === 'Markdoc Guide');
    expect(mdocTask).toBeDefined();
    const mdocRecord = JSON.parse(await readFile(join(manualDir, mdocTask.file), 'utf8'));
    const mdocMd = mdocRecord.map((item: { markdown: string }) => item.markdown).join('\n');
    expect(mdocMd).toContain('Markdoc DSD callout.');
    expect(mdocMd).not.toContain('shadowrootmode');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
