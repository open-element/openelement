import { visit, SKIP } from 'unist-util-visit';
import { renderedTree } from './pages.js';
import metadata from '@doc-kit/core/metadata';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fromHtml } from 'hast-util-from-html';
import { toMdast } from 'hast-util-to-mdast';
import { sanitize, defaultSchema } from 'hast-util-sanitize';
import { renderSource, frontmatter } from './formats.js';
import { expandIslandsInTree, stripDeclarativeShadowDom, validateIslands } from '../islands.js';

function islandSanitizeSchema(islands) {
  if (!islands.length) {
    return {
      ...defaultSchema,
      tagNames: [...defaultSchema.tagNames, 'aside', 'section', 'mark'],
    };
  }
  const islandTags = islands.map((item) => item.tag);
  const attributes = { ...(defaultSchema.attributes ?? {}) };
  for (const tag of islandTags) {
    // Allow standard/data attributes on explicitly admitted custom elements,
    // while keeping event-handler attributes blocked by hast-util-sanitize.
    attributes[tag] = [
      ...(attributes['*'] ?? []),
      'variant',
      'appearance',
      'size',
      'pill',
      'open',
      'name',
      'value',
      'label',
      'href',
      'role',
      'slot',
      'part',
      ['data*'],
      ['aria*'],
    ];
  }
  return {
    ...defaultSchema,
    tagNames: [...defaultSchema.tagNames, 'aside', 'section', 'mark', ...islandTags],
    attributes,
  };
}

// Keep the component markup for the site. Core indexes its readable content
// using the same metadata generator as Markdown, including YAML and anchors.
export async function compileDocument(path, file, options = {}) {
  const islands = validateIslands(options.islands ?? [], options.base ?? '/');
  const source = await readFile(file, 'utf8');
  const yaml = frontmatter.exec(source);
  const html = await renderSource(resolve(file), source.slice(yaml?.[0].length ?? 0), options);
  const fragment = fromHtml(html, { fragment: true });
  const rendered = file.endsWith('.mdx')
    ? fragment
    : sanitize(fragment, islandSanitizeSchema(islands));
  visit(rendered, (node) => {
    if (node.tagName === 'script' || node.tagName === 'style') return SKIP;
    if (node.type === 'text' && options.transformText)
      node.value = options.transformText(node.value);
    // Explicit heading IDs go through the same collision checks as generated slugs.
    if (rendered !== fragment && /^h[1-6]$/.test(node.tagName) && node.properties.id)
      node.properties.id = node.properties.id.slice(defaultSchema.clobberPrefix.length);
  });
  await expandIslandsInTree(rendered, islands);
  // Strip Declarative Shadow DOM templates before projecting into Markdown AST
  // so `oros manual` / `agent-docs.json` keeps clean semantic Light DOM text.
  const tree = toMdast(stripDeclarativeShadowDom(rendered));
  if (yaml) tree.children.unshift({ type: 'html', value: '<!-- YAML\n' + yaml[1] + '\n-->' });
  const entries = await metadata.processChunk([{ path, tree }], [0], {});
  if (!entries.length) throw Error(file + ': empty document');
  entries[0][renderedTree] = rendered;
  return entries;
}
