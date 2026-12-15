import { indexSite } from './search.mjs';
export { indexSite };
import { metadata, getConfig } from './core.mjs';
import { writeSite } from './layout.mjs';
import { toHast } from 'mdast-util-to-hast';
import { visit } from 'unist-util-visit';
import { defaultSchema, sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';
import { pages } from './pages.mjs';

function article(
  { path, lang, title, blocks, metadata },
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
  const tree = sanitize(toHast({ type: 'root', children }, { clobberPrefix: '' }));
  const anchors = new Set(headings.map(({ slug }) => slug));
  // Sanitization prefixes IDs and ARIA references but leaves fragment URLs alone.
  visit(tree, 'element', ({ properties: props }) => {
    if (props.id && anchors.has(props.id)) throw Error(`Oros: duplicate #${props.id}`);
    if ('dataFootnoteRef' in props || 'dataFootnoteBackref' in props)
      props.href = '#' + defaultSchema.clobberPrefix + props.href.slice(1);
  });
  let index = 0;
  for (const node of tree.children) {
    if (/^h[1-6]$/.test(node.tagName)) {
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
    metadata,
    html: toHtml(tree, { allowDangerousHtml: Boolean(highlight) }),
    hasHeading: blocks.some(({ depth }) => depth === 1),
  };
}

export async function buildArticles(input, options = {}) {
  const entries = await metadata(input);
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
  const { createHighlighter, createCssVariablesTheme } = await import('shiki');
  const { highlightClasses } = await import('./highlight.mjs');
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
  const theme = createCssVariablesTheme({ variablePrefix: '--shiki-' });
  const highlighter = await createHighlighter({
    themes: [theme],
    langs: [...languages.keys()],
  });

  return {
    dispose: () => highlighter.dispose(),
    highlight(code, lang, fallback) {
      const label = languages.get(lang) ?? 'Code';
      const html = languages.has(lang)
        ? highlighter.codeToHtml(code, { lang, theme, transformers: [highlightClasses] })
        : fallback;
      return `<figure class="sample${label === 'Terminal' ? ' terminal' : ''}"><figcaption>${label}</figcaption>${html}</figure>`;
    },
  };
}

export async function buildSite({ input = ['docs/**/*.md'], output = 'dist', ...options } = {}) {
  return (await site(await metadata(input), { output, ...options })).index;
}

export default {
  name: 'oros-html',
  dependsOn: '@doc-kit/core/metadata',
  async generate(entries) {
    return (await site(entries, getConfig('oros-html'))).html;
  },
};
