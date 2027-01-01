/** Bind reading-page font preloads to the assets actually emitted by Vite. */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fromHtml } from 'hast-util-from-html';

export async function preloadFonts(
  dist: string,
  {
    sources,
    matches,
  }: {
    sources: string[];
    matches: (html: string) => boolean;
  },
) {
  if (!sources.length || new Set(sources).size !== sources.length)
    throw Error('Expected distinct font sources');
  const client = join(dist, 'client');
  const manifest = JSON.parse(
    await readFile(join(client, '.vite/manifest.json'), 'utf8'),
  ) as Record<string, { src?: string; file?: string }>;
  const hrefs: string[] = [];
  for (const source of sources) {
    const found = Object.values(manifest).filter((entry) => entry.src?.endsWith(`/${source}`));
    if (found.length !== 1)
      throw new Error(`Expected one Vite asset for ${source}, got ${found.length}`);
    const file = found[0]!.file;
    if (!file || !/^assets\/[\w-]+\.woff2$/.test(file)) {
      throw new Error(`Invalid emitted font path for ${source}: ${file}`);
    }
    if (!(await stat(join(client, file))).isFile()) throw new Error(`Missing font asset: ${file}`);
    hrefs.push(`/client/${file}`);
  }

  const links = hrefs
    .map(
      (href) =>
        `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="${href}">`,
    )
    .join('');
  const stylesheetReads = new Map<string, Promise<string>>();
  const pages: Array<{ path: string; html: string }> = [];
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const path = join(entry.parentPath, entry.name);
    const html = await readFile(path, 'utf8');
    if (!matches(html)) continue;
    const head = html.slice(0, html.indexOf('</head>'));
    const tags = fromHtml(head, { fragment: true }).children.flatMap((node) =>
      node.type === 'element' && node.tagName === 'link' ? [node.properties] : [],
    );
    const existing = tags.filter((tag) => String(tag.rel) === 'preload' && tag.as === 'font');
    if (
      (html.match(/<head>/g) ?? []).length !== 1 ||
      !html.includes('</head>') ||
      (existing.length > 0 &&
        (existing.length !== sources.length || !html.includes(`<head>${links}`)))
    ) {
      throw new Error(`Invalid head or existing font preload in ${path}`);
    }
    const cssHrefs = tags.flatMap((tag) =>
      String(tag.rel) === 'stylesheet' && typeof tag.href === 'string'
        ? [tag.href.split('?')[0]!]
        : [],
    );
    const sheets = await Promise.all(
      cssHrefs
        .filter((href) => href.startsWith('/'))
        .map((href) => {
          const path = resolve(dist, `.${href}`);
          if (!path.startsWith(`${dist}${sep}`))
            throw new Error(`Invalid stylesheet path: ${href}`);
          let pending = stylesheetReads.get(path);
          if (!pending) {
            pending = readFile(path, 'utf8');
            stylesheetReads.set(path, pending);
          }
          return pending;
        }),
    );
    for (const href of hrefs) {
      if (!sheets.some((sheet) => sheet.includes(href)))
        throw new Error(`Font ${href} is not referenced by document CSS in ${path}`);
    }
    pages.push({ path, html: existing.length ? html : html.replace('<head>', `<head>${links}`) });
  }
  if (!pages.length) throw new Error('No matching pages found for font preloads');
  for (const page of pages) await writeFile(page.path, page.html);
  console.log(`font preloads written to ${pages.length} pages`);
}
