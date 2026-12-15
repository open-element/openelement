import { escapeHtml as text, escapeAttr as attr } from '@openelement/element/html';
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { emit } from './pages.mjs';
import { indexSite } from './search.mjs';

const marker = '<!doctype html><!-- Oros -->';
const language = (lang) => new Intl.DisplayNames([lang], { type: 'language' }).of(lang);
const link = ({ href, title, lang }, extra = '') =>
  `<a href="${attr(href)}" lang="${attr(lang)}"${extra}>${text(title)}</a>`;

function render(page, index, options) {
  const { title, lang, href, outline, html, hasHeading, group } = page;
  const { title: brand, header, origin, base, stylesheet, search } = options;
  const zh = lang.startsWith('zh');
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
    .map((item) => link({ ...item, title: language(item.lang) }, ` hreflang="${attr(item.lang)}"`))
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
  const toc = zh ? '本页目录' : 'On this page';
  const pages = zh ? '文档' : 'Documentation';
  const find = zh ? '搜索文档' : 'Search documentation';
  return `${marker}<html lang="${attr(lang)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(brand ? title + ' · ' + brand : title)}</title>${head}
<link rel="stylesheet" href="${attr(stylesheet ?? base + 'oros.css')}">
<script type="module" src="${base}oros.js"></script></head><body>
<a class="skip" href="#oros-content">${zh ? '跳到正文' : 'Skip to content'}</a>
<header>${header ? header({ lang, title, href }) : text(brand ?? '')}</header>
<div class="oros-layout"><nav class="oros-pages" aria-label="${pages}">
${search ? `<form role="search" hidden><label>${find}<input type="search" autocomplete="off"></label><div role="status"></div><ul></ul></form>` : ''}
<h2>${pages}</h2>${topics}${alternates}</nav>
<main id="oros-content" tabindex="-1" data-pagefind-body>${hasHeading ? '' : '<h1>' + text(title) + '</h1>'}${html}</main>
${contents ? `<aside class="oros-outline"><h2>${toc}</h2><nav aria-label="${toc}">${contents}</nav></aside>` : ''}
<nav class="oros-neighbors" aria-label="${zh ? '相邻页面' : 'Adjacent pages'}">${neighbor(-1, 'prev')}${neighbor(1, 'next')}</nav>
</div></body></html>`;
}

export async function writeSite(articles, options) {
  const { output, base = '/', origin, assets, search, stylesheet } = options;
  if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error('Oros: expected a root-relative base directory');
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
  const files = new Map(
    pages.map((page) => [page.path.slice(1) + '.html', render(page, index, { ...options, base })]),
  );
  await mkdir(output, { recursive: true });
  if (assets) {
    for (const entry of await readdir(assets, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const source = join(entry.parentPath, entry.name);
      const name = relative(assets, source).replaceAll('\\', '/');
      if (
        !entry.isFile() ||
        files.has(name) ||
        /^(?:articles\.json$|oros\.(?:js|css)$|pagefind\/)/.test(name)
      )
        throw Error('Oros: conflicting asset ' + name);
      await emit(output, name, await readFile(source));
    }
  }
  for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const file = join(entry.parentPath, entry.name);
    if (
      !files.has(relative(output, file).replaceAll('\\', '/')) &&
      (await readFile(file, 'utf8')).startsWith(marker)
    )
      await rm(file);
  }
  for (const name of stylesheet ? ['oros.js'] : ['oros.js', 'oros.css'])
    await cp(new URL(name, import.meta.url), join(output, name));
  await Promise.all([...files].map(([name, html]) => emit(output, name, html)));
  await emit(output, 'articles.json', JSON.stringify(index));
  if (search) await indexSite(output, base);
  return { index, html: [...files.values()] };
}
