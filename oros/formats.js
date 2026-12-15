import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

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
  const { build } = await import('esbuild');
  const { resolve } = await import('import-meta-resolve');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const compileFile = async (path, value) =>
    String(
      await compile({ path, value }, { format: 'mdx', providerImportSource: '@mdx-js/react' }),
    );
  const { outputFiles } = await build({
    stdin: {
      contents: await compileFile(path, source),
      sourcefile: path,
      resolveDir: dirname(path),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    logLevel: 'silent',
    plugins: [
      {
        name: 'oros-mdx',
        setup(builder) {
          builder.onLoad({ filter: /\.mdx$/ }, async ({ path }) => ({
            contents: await compileFile(
              path,
              (await readFile(path, 'utf8')).replace(frontmatter, ''),
            ),
            resolveDir: dirname(path),
          }));
          // A data URL has no package scope. Share Oros's React instance and
          // resolve the author's packages from the importing module.
          builder.onResolve({ filter: /^[^./]/ }, ({ path: specifier, importer }) => ({
            path: /^(?:react|react-dom|@mdx-js\/react)(?:\/|$)/.test(specifier)
              ? import.meta.resolve(specifier)
              : resolve(specifier, pathToFileURL(importer || path).href),
            external: true,
          }));
        },
      },
    ],
  });
  const code = Buffer.from(outputFiles[0].contents).toString('base64');
  const { default: Document } = await import(`data:text/javascript;base64,${code}`);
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
