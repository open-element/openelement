import { toHast } from 'mdast-util-to-hast';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import { defaultSchema, sanitize } from 'hast-util-sanitize';
import { toHtml } from 'hast-util-to-html';

export function article(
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
  let codeRegions = 0;
  let tableRegions = 0;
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
      const href = normalizeHref(node.properties.href, { path, lang });
      if (!['http:', 'https:', 'mailto:'].includes(new URL(href, 'https://oros.invalid').protocol))
        throw Error(path + ': unsupported URL ' + href);
      node.properties.href = href;
    }
    if (node.tagName === 'pre') {
      node.properties.tabIndex = 0;
      node.properties.role = 'region';
      node.properties.ariaLabel ??= (lang === 'zh' ? '代码示例 ' : 'Code example ') + ++codeRegions;
    }
    if (node.tagName === 'table') {
      node.properties.ariaLabel ??= (lang === 'zh' ? '数据表格 ' : 'Data table ') + ++tableRegions;
    }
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
  // Keep native table/row/cell semantics intact: a focusable scroll wrapper
  // owns horizontal overflow instead of forcing `display: block` on <table>.
  visit(tree, 'element', (node, index, parent) => {
    if (node.tagName !== 'table' || !parent || typeof index !== 'number') return;
    parent.children[index] = {
      type: 'element',
      tagName: 'div',
      properties: {
        className: ['oros-table-wrap'],
        tabIndex: 0,
        role: 'group',
        ariaLabel: 'Scrollable table',
      },
      children: [node],
    };
  });
  let hasRawNodes = Boolean(highlight);
  visit(tree, 'raw', () => {
    hasRawNodes = true;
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
    html: toHtml(tree, { allowDangerousHtml: hasRawNodes }),
    hasHeading: rendered
      ? blocks.some((b) => b.depth === 1 && b.text)
      : blocks.some(({ depth }) => depth === 1),
  };
}
