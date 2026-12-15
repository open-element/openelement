import { renderedTree } from './pages.js';
import metadata from '@doc-kit/core/metadata';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fromHtml } from 'hast-util-from-html';
import { toMdast } from 'hast-util-to-mdast';
import { sanitize, defaultSchema } from 'hast-util-sanitize';
import { renderSource, frontmatter } from './formats.js';

// Keep the component markup for the site. Core indexes its readable content
// using the same metadata generator as Markdown, including YAML and anchors.
export async function compileDocument(path, file, options) {
  const source = await readFile(file, 'utf8');
  const yaml = frontmatter.exec(source);
  const html = await renderSource(resolve(file), source.slice(yaml?.[0].length ?? 0), options);
  const fragment = fromHtml(html, { fragment: true });
  const rendered = file.endsWith('.mdx')
    ? fragment
    : sanitize(fragment, {
        ...defaultSchema,
        tagNames: [...defaultSchema.tagNames, 'aside', 'section', 'mark'],
      });
  const tree = toMdast(rendered);
  if (yaml) tree.children.unshift({ type: 'html', value: '<!-- YAML\n' + yaml[1] + '\n-->' });
  const entries = await metadata.processChunk([{ path, tree }], [0], {});
  if (!entries.length) throw Error(file + ': empty document');
  entries[0][renderedTree] = rendered;
  return entries;
}
