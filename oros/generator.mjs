import getConfig from '@doc-kit/core/utils/configuration/index.mjs';
import { escapeHtml, escapeAttr } from '@openelement/element/html';
import { toHast } from 'mdast-util-to-hast';
import { sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { pages, emit } from './pages.mjs';

export function render({ lang, title, blocks }) {
  const parts = blocks.map(({ text, slug, depth, body }) => {
    const id = slug ? ` id="${escapeAttr(slug)}"` : '';
    return (
      `<h${depth}${id}>${escapeHtml(text || title)}</h${depth}>` + toHtml(sanitize(toHast(body)))
    );
  });
  if (blocks[0].depth !== 1) parts.unshift(`<h1>${escapeHtml(title)}</h1>`);
  return `<!doctype html><html lang="${escapeAttr(lang)}"><meta charset="utf-8"><title>${escapeHtml(title)}</title><main>${parts.join('\n')}</main></html>`;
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
