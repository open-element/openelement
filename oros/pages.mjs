import { toString } from 'mdast-util-to-string';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { visit } from 'unist-util-visit';

export function pages(
  entries,
  extension = '.html',
  { reservedIds = [], headingId, language } = {},
) {
  if (!entries?.length) throw Error('Oros: expected Doc Kit Core ^1.4.1 metadata');
  const result = [...Map.groupBy(entries, (entry) => entry.path)]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, sections]) => {
      const first = sections[0];
      if (!/^([/][\p{L}\p{N}_-][\p{L}\p{N}_.-]*)+$/u.test(path)) {
        throw Error(`Oros: unsupported document path ${path}`);
      }
      const title = first.title || first.heading?.data?.text || first.basename;
      const lang = first.lang || language?.(path) || 'en';
      if (typeof title !== 'string' || typeof lang !== 'string')
        throw Error(`${path}: invalid title or language`);
      const anchors = new Set(reservedIds);
      const blocks = [];
      for (const { heading, content, mdx, api, basename: stem } of sections) {
        if (api !== first.api || stem !== basename(path))
          throw Error(`${path}: conflicting document identity`);
        const index = content?.children?.findIndex((node) => node.type === 'heading') ?? -1;
        if (
          !Number.isInteger(heading?.depth) ||
          heading.depth < 1 ||
          heading.depth > 6 ||
          mdx ||
          content?.type !== 'root' ||
          heading.type !== 'heading' ||
          index < 0 ||
          content.children[index].data?.slug !== heading.data?.slug ||
          (index > 0 && blocks.length)
        ) {
          throw Error(`${path}: expected Markdown sections from Doc Kit Core ^1.4.1`);
        }
        visit(content, (node) => {
          if (node.type === 'imageReference')
            throw Error(`${path}: Core metadata omits image definitions; use an inline image URL`);
          if (node.type === 'html')
            throw Error(
              `${path}${node.position ? ':' + node.position.start.line : ''}: raw HTML is unsupported`,
            );
        });
        const text = toString(heading);
        const slug = headingId?.(text, new Set(anchors)) ?? heading.data.slug;
        if (typeof slug !== 'string' || /[\s#]/.test(slug))
          throw Error(path + ': invalid heading ID');
        if (slug && anchors.has(slug)) throw Error(`${path}: duplicate #${slug}`);
        anchors.add(slug);
        const body = (children) => structuredClone({ type: 'root', children });
        if (index > 0)
          blocks.push({
            text: title,
            slug: '',
            depth: 0,
            body: body(content.children.slice(0, index)),
          });
        blocks.push({
          text,
          slug,
          depth: heading.depth,
          inline: structuredClone(heading.children),
          body: body(content.children.slice(index + 1)),
        });
      }
      return { path, lang, title, blocks };
    });
  const routes = new Map(result.map((page) => [page.path + '.html', page.blocks]));
  for (const { path, blocks } of result) {
    for (const { body, inline = [] } of blocks) {
      visit({ type: 'root', children: [...inline, ...body.children] }, (node) => {
        if (!['link', 'definition', 'image'].includes(node.type)) return;
        const target = new URL(node.url, 'https://oros.invalid' + path + '.html');
        if (!['http:', 'https:', 'mailto:'].includes(target.protocol))
          throw Error(path + ': unsupported URL ' + node.url);
        if (target.origin !== 'https://oros.invalid') return;
        const route = decodeURIComponent(target.pathname).replace(/\.md$/, '.html');
        if (!route.endsWith('.html')) return;
        const destination = routes.get(route);
        if (
          !destination ||
          (target.hash &&
            !reservedIds.includes(decodeURIComponent(target.hash.slice(1))) &&
            !destination.some((block) => block.slug === decodeURIComponent(target.hash.slice(1))))
        ) {
          throw Error(path + ': unknown target ' + node.url);
        }
        node.url = node.url.replace(/^([^?#]*)\.(?:md|html)(?=[?#]|$)/, '$1' + extension);
      });
    }
  }
  return result;
}

export async function emit(output, file, content) {
  if (!output) throw new Error('Oros requires an output directory');
  const name = join(output, file);
  await mkdir(dirname(name), { recursive: true });
  await writeFile(name, content);
}
