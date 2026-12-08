/** Bind reading-page font preloads to the assets actually emitted by Vite. */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attributeValue, findTagsNamed } from '../../tools/lib/built-html.ts';

const dist = resolve(process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url)));
const client = join(dist, 'client');
const manifest = JSON.parse(await readFile(join(client, '.vite/manifest.json'), 'utf8')) as Record<
  string,
  { src?: string; file?: string }
>;
const fonts = [
  ['@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'inter'],
  [
    '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
    'jetbrains-mono',
  ],
] as const;
const hrefs: string[] = [];
for (const [source, family] of fonts) {
  const matches = Object.values(manifest).filter((entry) => entry.src?.endsWith(`/${source}`));
  if (matches.length !== 1)
    throw new Error(`Expected one Vite asset for ${source}, got ${matches.length}`);
  const file = matches[0]!.file;
  if (!file || !new RegExp(`^assets/${family}-latin-wght-normal-[\\w-]+\\.woff2$`).test(file)) {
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
const pages: Array<{ path: string; html: string }> = [];
for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
  const path = join(entry.parentPath, entry.name);
  const html = await readFile(path, 'utf8');
  if (!/<open-reading-shell(?=[\s/>])/i.test(html)) continue;
  const fontPreloads = findTagsNamed(html, 'link').filter(
    (tag) =>
      attributeValue(tag, 'rel')?.toLowerCase() === 'preload' &&
      attributeValue(tag, 'as')?.toLowerCase() === 'font',
  );
  const existing = fontPreloads.map((tag) => tag.raw);
  if (
    (html.match(/<head>/g) ?? []).length !== 1 ||
    !html.includes('</head>') ||
    (existing.length > 0 && (existing.length !== 2 || !html.includes(`<head>${links}`)))
  ) {
    throw new Error(`Invalid head or existing font preload in ${path}`);
  }
  const head = html.slice(0, html.indexOf('</head>'));
  const cssHrefs = findTagsNamed(head, 'link')
    .filter((tag) => attributeValue(tag, 'rel') === 'stylesheet')
    .map((tag) => attributeValue(tag, 'href'))
    .filter((href): href is string => href !== undefined)
    .map((href) => href.split('?')[0]!);
  const sheets = await Promise.all(
    cssHrefs
      .filter((href) => href.startsWith('/'))
      .map((href) => {
        const path = resolve(dist, `.${href}`);
        if (!path.startsWith(`${dist}${sep}`)) throw new Error(`Invalid stylesheet path: ${href}`);
        return readFile(path, 'utf8');
      }),
  );
  for (const href of hrefs) {
    if (!sheets.some((sheet) => sheet.includes(href)))
      throw new Error(`Font ${href} is not referenced by document CSS in ${path}`);
  }
  pages.push({ path, html: existing.length ? html : html.replace('<head>', `<head>${links}`) });
}
if (!pages.length) throw new Error('No reading-shell pages found for font preloads');
for (const page of pages) await writeFile(page.path, page.html);
console.log(`reading font preloads written to ${pages.length} pages`);
