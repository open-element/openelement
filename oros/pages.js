import { toString } from 'mdast-util-to-string';
import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { visit } from 'unist-util-visit';

export function checkBase(base) {
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error('Oros: expected a root-relative base directory');
}

// Authored front matter must never substitute a pre-rendered tree.
export const renderedTree = Symbol('renderedTree');

export function pages(
  entries,
  extension = '.html',
  { reservedIds = [], headingId, language, transformText } = {},
) {
  if (!entries?.length)
    throw Error('Oros: expected Doc Kit Core metadata. Check the document input patterns.');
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
      const rendered = first[renderedTree];
      const ids = [];
      if (rendered)
        visit(rendered, 'element', ({ tagName, properties: { id } }) => {
          if (/^h[1-6]$/.test(tagName)) ids.push(id);
          else if (id) {
            if (anchors.has(id)) throw Error(path + ': duplicate #' + id);
            anchors.add(id);
          }
        });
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
          throw Error(`${path}: expected Markdown sections from Doc Kit Core`);
        }
        visit(content, (node) => {
          if (node.type === 'imageReference')
            throw Error(`${path}: Core metadata omits image definitions; use an inline image URL`);
          if (node.type === 'html')
            throw Error(
              `${path}${node.position ? ':' + node.position.start.line : ''}: raw HTML is unsupported`,
            );
        });
        const clone = (children) => {
          const tree = structuredClone({ type: 'root', children });
          visit(tree, 'typeAnnotation', (node, index, parent) => {
            // Keep Core's resolved links in both targets. Restore the delimiters
            // for plain text and template markers such as {{VERSION}}.
            const text = (value) => ({ type: 'text', value });
            const parts = [];
            let cursor = 0;
            for (const { start, end, href } of node.data?.links ?? []) {
              parts.push(text(node.value.slice(cursor, start)), {
                type: 'link',
                url: href,
                children: [text(node.value.slice(start, end))],
              });
              cursor = end;
            }
            parts.push(text(node.value.slice(cursor)));
            parts[0].value = '{' + parts[0].value;
            parts.at(-1).value += '}';
            parent.children.splice(index, 1, ...parts);
            return index + parts.length;
          });
          if (transformText && !rendered)
            visit(tree, (node) => {
              if (['text', 'code', 'inlineCode'].includes(node.type))
                node.value = transformText(node.value);
            });
          return tree;
        };
        if (heading.depth === 1 && blocks.some((block) => block.depth === 1))
          throw Error(path + ': multiple level-one headings');
        const titleTree = clone(heading.children);
        const text = toString(titleTree);
        const slug = ids.shift() ?? headingId?.(text, new Set(anchors)) ?? heading.data.slug;
        if (typeof slug !== 'string' || /[\s#]/.test(slug))
          throw Error(path + ': invalid heading ID');
        if (slug && anchors.has(slug)) throw Error(`${path}: duplicate #${slug}`);
        anchors.add(slug);
        if (index > 0)
          blocks.push({
            text: title,
            slug: '',
            depth: 0,
            body: clone(content.children.slice(0, index)),
          });
        blocks.push({
          text,
          slug,
          depth: heading.depth,
          inline: titleTree.children,
          body: clone(content.children.slice(index + 1)),
        });
      }
      const {
        title: authoredTitle,
        lede,
        section,
        order,
        layout,
        navLabel,
        locale,
        translationKey,
      } = first;
      return {
        path,
        lang,
        title,
        blocks,
        rendered,
        anchors,
        metadata: {
          title: authoredTitle,
          lede,
          section,
          order,
          layout,
          navLabel,
          locale,
          translationKey,
        },
      };
    });
  const routes = new Map(result.map((page) => [page.path + '.html', page.anchors]));
  for (const { path, blocks, rendered } of result) {
    const rewrite = (node) => {
      const target = new URL(node.url, 'https://oros.invalid' + path + '.html');
      if (!['http:', 'https:', 'mailto:'].includes(target.protocol))
        throw Error(path + ': unsupported URL ' + node.url);
      if (target.origin !== 'https://oros.invalid') return;
      const route = decodeURIComponent(target.pathname).replace(/\.md(?:x|oc)?$/, '.html');
      if (!route.endsWith('.html')) return;
      const destination = routes.get(route);
      if (
        !destination ||
        (target.hash && !destination.has(decodeURIComponent(target.hash.slice(1))))
      ) {
        throw Error(path + ': unknown target ' + node.url);
      }
      if (node.url && !node.url.startsWith('#') && !node.url.startsWith('?')) {
        const local = posix.relative(posix.dirname(path), route);
        node.url = (local.startsWith('../') ? local : './' + local) + target.search + target.hash;
      }
      node.url = node.url.replace(/^([^?#]*)\.(?:md|html)(?=[?#]|$)/, '$1' + extension);
    };
    for (const { body, inline = [] } of blocks) {
      visit({ type: 'root', children: [...inline, ...body.children] }, (node) => {
        if (['link', 'definition', 'image'].includes(node.type)) rewrite(node);
      });
    }
    if (rendered)
      visit(rendered, 'element', ({ tagName, properties }) => {
        if (tagName !== 'a' || !properties.href) return;
        const link = { url: properties.href };
        rewrite(link);
        properties.href = link.url;
      });
  }
  return result;
}

// Doc Kit runs generators concurrently. Keep temporary volume probes out of
// another generator's recursive directory scan.
let checked = Promise.resolve();
export function checkOutput(output, targets = []) {
  const result = checked.then(() => inspectOutput(output, targets));
  checked = result.then(
    () => {},
    () => {},
  );
  return result;
}

// Only follow the user-selected parent. Never traverse links in the output tree.
async function inspectOutput(output, targets) {
  if (!output) throw Error('Oros requires an output directory');
  await mkdir(output, { recursive: true });
  const root = resolve(output);
  if ((await lstat(root)).isSymbolicLink()) throw Error('Oros: linked output directory');
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  // Detect aliases before writes or stale-file removal on insensitive volumes.
  const spelling = new Map();
  const pending = new Set();
  const claim = (name) => {
    const key = name.normalize('NFC').toLowerCase().toUpperCase().normalize('NFC');
    if (spelling.has(key) && spelling.get(key) !== name)
      throw Error(`Oros: conflicting output names ${spelling.get(key)} and ${name}`);
    spelling.set(key, name);
  };
  for (const target of targets) {
    if (target.split('/').some((part) => !part || part === '.' || part === '..'))
      throw Error('Oros: invalid output path ' + target);
    for (let name = target; name !== '.'; name = posix.dirname(name)) {
      claim(name);
      pending.add(name);
    }
  }
  for (const entry of entries) {
    const name = relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    claim(name);
    pending.delete(name);
    if (!entry.isFile() && !entry.isDirectory())
      throw Error('Oros: unsupported output entry ' + entry.name);
  }
  // Let the actual volume catch additional aliases in its own Unicode tables.
  for (const name of pending) {
    try {
      await lstat(join(root, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    throw Error('Oros: conflicting output names for ' + name);
  }
  // Names absent from the destination can alias each other too. Test new
  // Unicode spellings together on this volume, before exposing any output.
  if ([...pending].some((name) => /[^\u0020-\u007e]/u.test(name))) {
    const probe = await mkdtemp(join(root, '.oros-probe-'));
    try {
      for (const name of [...pending].sort()) {
        const path = join(probe, name);
        await mkdir(dirname(path), { recursive: true });
        try {
          await mkdir(path);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          throw Error('Oros: conflicting output names for ' + name);
        }
      }
    } finally {
      await rm(probe, { recursive: true });
    }
  }
  return entries;
}

export async function emit(output, file, content) {
  if (!output) throw new Error('Oros requires an output directory');
  const name = join(output, file);
  await mkdir(dirname(name), { recursive: true });
  const temporary = name + '.' + crypto.randomUUID();
  await writeFile(temporary, content, { flag: 'wx' });
  try {
    await rename(temporary, name);
  } finally {
    await rm(temporary, { force: true });
  }
}
