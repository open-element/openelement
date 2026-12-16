import { Caption, Sample } from './dist/shell.js';
import { trustedHtml } from '@openelement/element/html';
import { indexSite } from './search.js';
export { indexSite };
import { metadata, getConfig, defaultInput } from './core.js';
import { writeSite } from './layout.js';
import { toHast } from 'mdast-util-to-hast';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import { defaultSchema, sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { pages } from './pages.js';

function article(
  { path, lang, title, blocks, metadata, rendered },
  { sectionAnchor, normalizeHref, highlight } = {},
) {
  const outline = [];
  // Footnote definitions can occur in a different section from the reference.
  const children = [];
  const headings = [];
  for (const { text, slug, depth, body, inline } of blocks) {
    if (depth) {
      headings.push({ slug, text });
      if (depth === 2 || depth === 3) outline.push({ id: slug, label: text, level: depth });
      children.push({
        type: 'heading',
        depth,
        children: inline?.length ? inline : [{ type: 'text', value: text || title }],
      });
    }
    children.push(...body.children);
  }
  const tree = rendered ?? sanitize(toHast({ type: 'root', children }, { clobberPrefix: '' }));
  const anchors = new Set(headings.map(({ slug }) => slug));
  // Sanitization prefixes IDs and ARIA references but leaves fragment URLs alone.
  visit(tree, 'element', ({ properties: props }) => {
    if (!rendered && props.id && anchors.has(props.id)) throw Error(`Oros: duplicate #${props.id}`);
    if (!rendered && ('dataFootnoteRef' in props || 'dataFootnoteBackref' in props))
      props.href = '#' + defaultSchema.clobberPrefix + props.href.slice(1);
  });
  let index = 0;
  visit(tree, 'element', (node, _, parent) => {
    if ((rendered || parent === tree) && /^h[1-6]$/.test(node.tagName)) {
      if (!headings[index]) throw Error(path + ': inconsistent component headings');
      const { slug, text } = headings[index++];
      if (slug) node.properties.id = slug;
      if (slug && sectionAnchor && /^h[23]$/.test(node.tagName))
        node.children.push({
          type: 'element',
          tagName: 'a',
          properties: {
            className: ['heading-anchor'],
            href: '#' + slug,
            ariaLabel: sectionAnchor(lang, text),
          },
          children: [],
        });
    }
  });
  visit(tree, 'element', (node) => {
    if (node.tagName === 'a' && node.properties.href && normalizeHref) {
      const href = normalizeHref(node.properties.href);
      if (!['http:', 'https:', 'mailto:'].includes(new URL(href, 'https://oros.invalid').protocol))
        throw Error(path + ': unsupported URL ' + href);
      node.properties.href = href;
    }
    if (node.tagName === 'table' || node.tagName === 'pre') node.properties.tabIndex = 0;
    if (
      node.tagName === 'pre' &&
      highlight &&
      node.children[0]?.tagName === 'code' &&
      node.children[0].children.every((item) => item.type === 'text')
    ) {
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
    metadata,
    description:
      typeof metadata.lede === 'string' && metadata.lede.trim()
        ? metadata.lede.trim()
        : toString(tree.children.find((node) => node.tagName === 'p'))
            .replace(/\s+/g, ' ')
            .trim() || title,
    html: toHtml(tree, { allowDangerousHtml: Boolean(highlight) }),
    hasHeading: rendered
      ? blocks.some((b) => b.depth === 1 && b.text)
      : blocks.some(({ depth }) => depth === 1),
  };
}

export async function buildArticles(input, options = {}) {
  const entries = await metadata(input, options);
  return pages(entries, '.html', options).map((page) => article(page, options));
}

async function site(entries, options) {
  const reservedIds = ['oros-content', ...(options.reservedIds ?? [])];
  const documents = pages(entries, '.html', { ...options, reservedIds });
  const painter = options.highlight ? null : await createPainter();
  try {
    const highlight = options.highlight ?? painter.highlight;
    const articles = documents.map((page) => article(page, { ...options, highlight }));
    return await writeSite(articles, options);
  } finally {
    painter?.dispose();
  }
}

async function createPainter() {
  const { createCodeHighlighter } = await import('./highlight.js');
  const languages = new Map(
    Object.entries({
      sh: 'Terminal',
      js: 'JavaScript',
      json: 'JSON',
      md: 'Markdown',
      yaml: 'YAML',
      ts: 'TypeScript',
      tsx: 'TSX',
      css: 'CSS',
      bash: 'Terminal',
      shell: 'Terminal',
    }),
  );
  const highlighter = await createCodeHighlighter([...languages.keys()]);
  return {
    dispose: highlighter.dispose,
    highlight(code, lang, fallback) {
      const label = languages.get(lang) ?? 'Code';
      const html = languages.has(lang) ? highlighter.render(code, lang) : fallback;
      return Sample({
        classes: label === 'Terminal' ? 'sample terminal' : 'sample',
        content: trustedHtml(Caption({ label }) + html),
      });
    },
  };
}

export async function buildSite({ input = defaultInput, output = 'dist', ...options } = {}) {
  return (await site(await metadata(input, options), { output, ...options })).index;
}

export default {
  name: 'oros-html',
  dependsOn: '@doc-kit/core/metadata',
  async generate(entries) {
    return (await site(entries, getConfig('oros-html'))).html;
  },
};
