import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { visit } from 'unist-util-visit';

export function pages(entries, extension = '.html') {
  if (!entries?.length) throw Error('Oros: expected Doc Kit Core ^1.4.1 metadata');
  const result = [...Map.groupBy(entries, (entry) => entry.path)]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, sections]) => {
      const first = sections[0];
      if (!/^([/][\p{L}\p{N}_-][\p{L}\p{N}_.-]*)+$/u.test(path)) {
        throw Error(`Oros: unsupported document path ${path}`);
      }
      const title = first.title || first.heading?.data?.text || first.basename;
      const lang = first.lang || 'en';
      if (typeof title !== 'string' || typeof lang !== 'string')
        throw Error(`${path}: invalid title or language`);
      const anchors = new Set();
      const blocks = sections.map(({ heading, content, mdx }) => {
        if (
          !Number.isInteger(heading?.depth) ||
          heading.depth < 1 ||
          heading.depth > 6 ||
          mdx ||
          content?.type !== 'root' ||
          content.children[0]?.type !== 'heading'
        ) {
          throw Error(`${path}: expected Markdown sections from Doc Kit Core ^1.4.1`);
        }
        const body = structuredClone({ type: 'root', children: content.children.slice(1) });
        visit(body, (node) => {
          if (node.type === 'html')
            throw Error(
              `${path}${node.position ? ':' + node.position.start.line : ''}: raw HTML is unsupported`,
            );
        });
        const { text, slug } = heading.data;
        if (slug && anchors.has(slug)) throw Error(`${path}: duplicate #${slug}`);
        anchors.add(slug);
        return { text, slug, depth: heading.depth, body };
      });
      return { path, lang, title, blocks };
    });
  const routes = new Map(result.map((page) => [page.path + '.html', page.blocks]));
  for (const { path, blocks } of result) {
    for (const { body } of blocks) {
      visit(body, (node) => {
        if (!['link', 'definition', 'image'].includes(node.type)) return;
        const target = new URL(node.url, 'https://oros.invalid' + path + '.html');
        if (!['http:', 'https:', 'mailto:'].includes(target.protocol))
          throw Error(path + ': unsupported URL ' + node.url);
        if (target.origin !== 'https://oros.invalid' || !target.pathname.endsWith('.html')) return;
        const destination = routes.get(decodeURIComponent(target.pathname));
        if (
          !destination ||
          (target.hash &&
            !destination.some((block) => block.slug === decodeURIComponent(target.hash.slice(1))))
        ) {
          throw Error(path + ': unknown target ' + node.url);
        }
        node.url = node.url.replace(/\.html(?=[?#]|$)/, extension);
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
