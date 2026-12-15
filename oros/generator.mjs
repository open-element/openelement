import getConfig from '@doc-kit/core/utils/configuration/index.mjs';
import { escapeHtml, escapeAttr } from '@openelement/element/html';
import { toHast } from 'mdast-util-to-hast';
import { visit } from 'unist-util-visit';
import { defaultSchema, sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { pages, emit } from './pages.mjs';

export function render({ lang, title, blocks }) {
  // Footnote definitions can occur in a different section from the reference.
  const children = [];
  const headings = [];
  for (const { text, slug, depth, body } of blocks) {
    if (depth) {
      headings.push(slug);
      children.push({ type: 'heading', depth, children: [{ type: 'text', value: text || title }] });
    }
    children.push(...body.children);
  }
  const tree = sanitize(toHast({ type: 'root', children }, { clobberPrefix: '' }));
  const anchors = new Set(headings);
  // Sanitization prefixes IDs and ARIA references but leaves fragment URLs alone.
  visit(tree, 'element', ({ properties: props }) => {
    if (props.id && anchors.has(props.id)) throw Error(`Oros: duplicate #${props.id}`);
    if ('dataFootnoteRef' in props || 'dataFootnoteBackref' in props)
      props.href = '#' + defaultSchema.clobberPrefix + props.href.slice(1);
  });
  let index = 0;
  for (const node of tree.children) {
    if (/^h[1-6]$/.test(node.tagName)) {
      const slug = headings[index++];
      if (slug) node.properties.id = slug;
    }
  }
  const h1 = blocks.some(({ depth }) => depth === 1) ? '' : `<h1>${escapeHtml(title)}</h1>`;
  return `<!doctype html><html lang="${escapeAttr(lang)}"><meta charset="utf-8"><title>${escapeHtml(title)}</title><main>${h1}${toHtml(tree)}</main></html>`;
}

export default {
  name: 'oros-html',
  dependsOn: '@doc-kit/core/metadata',
  generate(entries) {
    const { output } = getConfig('oros-html');
    return Promise.all(
      pages(entries).map(async (page) => {
        const html = render(page);
        await emit(output, page.path.slice(1) + '.html', html);
        return html;
      }),
    );
  },
};
