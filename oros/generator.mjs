import createGenerator from '@doc-kit/core';
import getConfig, { setConfig } from '@doc-kit/core/utils/configuration/index.mjs';
import { escapeHtml, escapeAttr } from '@openelement/element/html';
import { toHast } from 'mdast-util-to-hast';
import { visit } from 'unist-util-visit';
import { defaultSchema, sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { pages, emit } from './pages.mjs';

function article(
  { path, lang, title, blocks },
  { sectionAnchor, normalizeHref, highlight, transformText } = {},
) {
  const outline = [];
  // Footnote definitions can occur in a different section from the reference.
  const children = [];
  const headings = [];
  for (const { text, slug, depth, body, inline } of blocks) {
    if (depth) {
      headings.push(slug);
      if (depth === 2 || depth === 3) outline.push({ id: slug, label: text, level: depth });
      children.push({
        type: 'heading',
        depth,
        children: inline?.length ? inline : [{ type: 'text', value: text || title }],
      });
    }
    children.push(...body.children);
  }
  if (transformText)
    visit({ type: 'root', children }, (node) => {
      if (['text', 'code', 'inlineCode'].includes(node.type))
        node.value = transformText(node.value);
    });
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
      if (slug && sectionAnchor && /^h[23]$/.test(node.tagName))
        node.children.push({
          type: 'element',
          tagName: 'a',
          properties: {
            className: ['heading-anchor'],
            href: '#' + slug,
            ariaLabel: sectionAnchor(lang),
          },
          children: [],
        });
    }
  }
  visit(tree, 'element', (node) => {
    if (node.tagName === 'a' && node.properties.href && normalizeHref) {
      const href = normalizeHref(node.properties.href);
      if (!['http:', 'https:', 'mailto:'].includes(new URL(href, 'https://oros.invalid').protocol))
        throw Error(path + ': unsupported URL ' + href);
      node.properties.href = href;
    }
    if (node.tagName === 'table' || node.tagName === 'pre') node.properties.tabIndex = 0;
    if (node.tagName === 'pre' && highlight) {
      const code = node.children[0];
      const lang = code.properties.className?.[0]?.replace(/^language-/, '') ?? '';
      const html = highlight(code.children[0]?.value?.replace(/\n$/, '') ?? '', lang, toHtml(node));
      Object.assign(node, { type: 'raw', value: html, children: [] });
    }
  });
  return {
    path,
    lang,
    title,
    outline,
    html: toHtml(tree, { allowDangerousHtml: Boolean(highlight) }),
    hasHeading: blocks.some(({ depth }) => depth === 1),
  };
}

export async function buildArticles(input, options = {}) {
  const config = await setConfig({ input, target: ['@doc-kit/core/metadata'], threads: 1 });
  const [entries] = await createGenerator().runGenerators(config);
  return pages(entries, '.html', options).map((page) => article(page, options));
}

function documentHtml({ lang, title, html, hasHeading }, navigation = '') {
  const h1 = hasHeading ? '' : `<h1>${escapeHtml(title)}</h1>`;
  return `<!doctype html><html lang="${escapeAttr(lang)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>${navigation}<main data-pagefind-body>${h1}${html}</main></html>`;
}

function render(page) {
  return documentHtml(article(page));
}

export async function buildSite({
  input = ['docs/**/*.md'],
  output = 'dist',
  base = '/',
  ...options
} = {}) {
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error('Oros: expected a root-relative base directory');
  const articles = await buildArticles(input, options);
  const index = articles.map(({ path, title, lang, outline }) => ({
    href: base + path.slice(1) + '.html',
    title,
    lang,
    outline,
  }));
  const navigation =
    '<nav>' +
    index
      .map(
        ({ href, title, lang }) =>
          `<a lang="${escapeAttr(lang)}" href="${escapeAttr(href)}">${escapeHtml(title)}</a>`,
      )
      .join(' ') +
    '</nav>';
  await Promise.all(
    articles.map((page) =>
      emit(output, page.path.slice(1) + '.html', documentHtml(page, navigation)),
    ),
  );
  await emit(output, 'articles.json', JSON.stringify(index));
  return index;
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
