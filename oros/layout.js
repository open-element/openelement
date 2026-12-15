import { escapeHtml as text, escapeAttr as attr } from '@openelement/element/html';
import { hash } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { checkBase, checkOutput, emit } from './pages.js';
import { siteLocale } from './locale.js';
import { searchFiles } from './search.js';

const marker = '<!doctype html><!-- Oros -->';
const language = (lang) => new Intl.DisplayNames([lang], { type: 'language' }).of(lang);
const link = ({ href, title, lang }, extra = '') =>
  `<a href="${attr(href)}" lang="${attr(lang)}"${extra}>${text(title)}</a>`;

function render(page, index, options, locale) {
  const { title, lang, href, outline, html, hasHeading, group } = page;
  const { title: brand, header, origin, base, stylesheet, search } = options;
  const { t, dir, client } = locale;
  const local = index.filter((item) => item.lang === lang);
  const position = local.findIndex((item) => item.href === href);
  const translations = index.filter((item) => item.group === group);
  const neighbor = (offset, rel) => {
    const item = local[position + offset];
    return item ? link(item, ` rel="${rel}"`) : '';
  };
  const head = origin
    ? `<link rel="canonical" href="${attr(origin + href)}">` +
      translations
        .map(
          (item) =>
            `<link rel="alternate" hreflang="${attr(item.lang)}" href="${attr(origin + item.href)}">`,
        )
        .join('')
    : '';
  const alternates = translations
    .filter((item) => item.lang !== lang)
    .map((item) =>
      link(
        { ...item, title: language(item.lang) },
        ` hreflang="${attr(item.lang)}" data-sections="${item.outline.map(({ id }) => encodeURIComponent(id)).join(' ')}"`,
      ),
    )
    .join('');
  const topics = local
    .map((item) => link(item, item.href === href ? ' aria-current="page"' : ''))
    .join('');
  const contents = outline
    .map(
      ({ label, id, level }) =>
        `<a data-depth="${level}" href="#${attr(encodeURIComponent(id))}">${text(label)}</a>`,
    )
    .join('');
  const toc = attr(t('toc'));
  const pages = attr(t('pages'));
  const find = attr(t('search'));
  const glass =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
  const trigger = search
    ? `<button type="button" class="oros-search" hidden aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k">${glass}<span>${find}</span><kbd>Ctrl K</kbd></button>`
    : '';
  const dialog = search
    ? `<dialog class="oros-finder" aria-label="${find}" closedby="any">
<form role="search">${glass}<input type="search" aria-label="${find}" placeholder="${find}…" autocomplete="off" autofocus>
<button type="button" aria-keyshortcuts="Escape" title="Esc">${text(t('close'))}</button></form>
<div role="status"></div><ul></ul>
<footer><kbd>↑</kbd><kbd>↓</kbd>${text(t('navigate'))} <kbd>Enter</kbd>${text(t('open'))}</footer></dialog>`
    : '';
  return `${marker}<html lang="${attr(lang)}" dir="${dir}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(brand ? title + ' · ' + brand : title)}</title>${head}
<link rel="stylesheet" href="${base}oros.css">${stylesheet ? `<link rel="stylesheet" href="${attr(stylesheet)}">` : ''}
<script type="module" src="${base}oros.js"></script></head><body data-labels="${attr(client)}">
<a class="skip" href="#oros-content">${text(t('skip'))}</a>
<header>${header ? header({ lang, title, href }) : text(brand ?? '')}${trigger}${alternates}</header>${dialog}
<div class="oros-layout"><details class="oros-pages" open><summary>${pages}</summary>
<nav aria-label="${pages}">${topics}</nav></details>
${contents ? `<details class="oros-outline"><summary>${toc}</summary><nav aria-label="${toc}">${contents}</nav></details>` : ''}
<main id="oros-content" tabindex="-1" data-pagefind-body>${hasHeading ? '' : '<h1>' + text(title) + '</h1>'}${html}</main>
<nav class="oros-neighbors" aria-label="${attr(t('neighbors'))}">${neighbor(-1, 'prev')}${neighbor(1, 'next')}</nav>
</div></body></html>`;
}

export async function writeSite(articles, options) {
  const { output, base = '/', origin, assets, search, stylesheet } = options;
  checkBase(base);
  if (origin && (!/^https?:\/\//.test(origin) || new URL(origin).origin !== origin))
    throw Error('Oros: expected a site origin without a path');
  if (
    stylesheet &&
    !['https:', 'http:'].includes(new URL(stylesheet, 'https://oros.invalid').protocol)
  )
    throw Error('Oros: invalid stylesheet URL');
  const groups = new Set();
  const pages = articles
    .map((article) => {
      const {
        path,
        lang,
        metadata: { order = 0, translationKey = path },
      } = article;
      const key = JSON.stringify([lang, translationKey]);
      if (
        typeof translationKey !== 'string' ||
        !translationKey ||
        groups.has(key) ||
        !Number.isFinite(Number(order))
      )
        throw Error(`Oros: invalid order or conflicting translation at ${path} (${lang})`);
      groups.add(key);
      return {
        ...article,
        group: translationKey,
        order: Number(order),
        href: base + path.slice(1) + '.html',
      };
    })
    .sort((a, b) => a.order - b.order);
  const index = pages.map(({ href, title, lang, outline, group }) => ({
    href,
    title,
    lang,
    outline,
    group,
  }));
  const locale = await siteLocale(options.labels, search);
  const files = new Map(
    pages.map((page) => [
      page.path.slice(1) + '.html',
      render(page, index, { ...options, base }, locale(page.lang)),
    ]),
  );
  const state = '.oros-files.json';
  const html = [...files.values()];
  if (search) {
    const index = await searchFiles(files.keys(), (name) => files.get(name));
    for (const [name, data] of index.files) files.set('pagefind/' + name, data);
  }
  if (origin) {
    const urls = index.map(({ href }) => `  <url><loc>${text(origin + href)}</loc></url>`);
    files.set(
      'sitemap.xml',
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
    );
  }
  files.set('articles.json', JSON.stringify(index));
  const asset = (name) => readFile(new URL(name, import.meta.url));
  files.set('oros.js', await asset('oros.js'));
  files.set(
    'oros.css',
    Buffer.concat(await Promise.all([asset('oros.css'), asset('highlight.css')])),
  );
  if (assets) {
    for (const entry of await readdir(assets, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const source = join(entry.parentPath, entry.name);
      const name = relative(assets, source).replaceAll('\\', '/');
      if (
        !entry.isFile() ||
        files.has(name) ||
        name === state ||
        /^(?:oros\.css$|pagefind(?:\/|$)|agent-docs(?:\/|\.json$))/.test(name) ||
        name.split('/').includes('..')
      )
        throw Error('Oros: conflicting asset ' + name);
      files.set(name, await readFile(source));
    }
  }

  // Inspect actual output paths. A state file can never supply a deletion path.
  const entries = await checkOutput(output, [...files.keys(), state, 'pagefind']);
  const previous = entries.some(
    (entry) => relative(output, join(entry.parentPath, entry.name)) === state,
  )
    ? new Map(JSON.parse(await readFile(join(output, state), 'utf8')))
    : new Map();
  const stale = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const key = relative(output, file).replaceAll('\\', '/');
    if (!files.has(key) && !previous.has(key)) continue;
    if (previous.get(key) !== hash('sha256', await readFile(file)))
      throw Error('Oros: conflicting output ' + key);
    if (!files.has(key)) stale.push(file);
  }
  const next = [];
  for (const [name, data] of files) {
    await emit(output, name, data);
    next.push([name, hash('sha256', data)]);
  }
  for (const file of stale) await rm(file);
  await emit(output, state, JSON.stringify(next));
  return { index, html };
}
