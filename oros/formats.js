import { readFile } from 'node:fs/promises';

export const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/;

async function markdoc(source, config) {
  const { default: Markdoc } = await import('@markdoc/markdoc');
  const tree = Markdoc.parse(source);
  const issues = await Markdoc.validate(tree, config);
  for (const { error, lines } of issues) {
    if (error.level === 'critical' || error.level === 'error')
      throw Error(`line ${lines[0] + 1}: ${error.id}: ${error.message}`);
  }
  const output = await Markdoc.transform(tree, config);
  // Oros owns the article wrapper unless the author supplies a document schema.
  return Markdoc.renderers.html(config.nodes?.document ? output : output.children);
}

async function mdx(path, source, components) {
  const { compile } = await import('@mdx-js/mdx');
  const { MDXProvider } = await import('@mdx-js/react');
  const { runnerImport } = await import('vite');
  const { default: gfm } = await import('remark-gfm');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const {
    module: { default: Document },
  } = await runnerImport(path, {
    root: import.meta.dirname,
    resolve: { dedupe: ['react', 'react-dom', '@mdx-js/react'] },
    plugins: [
      {
        name: 'oros-mdx',
        enforce: 'pre',
        async load(id) {
          if (!id.endsWith('.mdx')) return;
          const value =
            id === path ? source : (await readFile(id, 'utf8')).replace(frontmatter, '');
          return String(
            await compile(
              { path: id, value },
              { format: 'mdx', providerImportSource: '@mdx-js/react', remarkPlugins: [gfm] },
            ),
          );
        },
      },
    ],
  });
  return renderToStaticMarkup(createElement(MDXProvider, { components }, createElement(Document)));
}

export async function renderSource(path, source, options = {}) {
  try {
    if (path.endsWith('.mdoc')) return await markdoc(source, options.markdoc || {});
    if (options.mdx !== true && !options.mdx?.components)
      throw Error('enable mdx only for trusted sources');
    return await mdx(path, source, options.mdx.components);
  } catch (cause) {
    throw Error(`${path}: ${cause.message}`, { cause });
  }
}
