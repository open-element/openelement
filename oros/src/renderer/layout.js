import { sitemapXml } from '../application/sitemap.ts';
import { checkOutput, emit } from '../output.js';
import { trustedHtml, wrapInDocument } from '@openelement/element/html';
import { hash } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { checkBase, cleanPath } from '../paths.js';
import { siteLocale } from './locale.js';
import { searchFiles } from '../search.js';
import { collectUsedIslands, validateIslands } from '../islands.js';

import {
  Skip,
  Header,
  Brand,
  Languages,
  Search,
  Modal,
  Language,
  Layout,
  Chapters,
  Outline,
  Article,
  Neighbors,
  Heading,
} from './shell.js';

function canonicalUrl({ origin, cleanCanonicalUrls }, href) {
  return origin + (cleanCanonicalUrls ? cleanPath(href) : href);
}

function render(page, index, options, locale) {
  const { title, lang, href, outline, html, hasHeading, group } = page;
  const { title: brand, header, origin, base, stylesheet, search } = options;
  const { t, dir, client } = locale;
  const home = page.metadata.layout === 'home';
  const local = index.filter((item) => item.lang === lang);
  const position = local.findIndex((item) => item.href === href);
  const translations = index.filter((item) => item.group === group);
  const languages = translations
    .filter((item) => item.lang !== lang)
    .map((item) =>
      Language({
        href: item.href,
        lang: item.lang,
        sections: outline
          .map(({ id }, position) => {
            const translated =
              item.outline.find((section) => section.id === id) ??
              (options.alignedSections && item.outline.length === outline.length
                ? item.outline[position]
                : undefined);
            return encodeURIComponent(translated?.id ?? '');
          })
          .join(' '),
        label: new Intl.DisplayNames([item.lang], { type: 'language' }).of(item.lang),
      }),
    );
  const links = [{ rel: 'stylesheet', href: base + 'oros.css' }];
  if (options.icon) links.push({ rel: 'icon', href: options.icon });
  if (stylesheet) links.push({ rel: 'stylesheet', href: stylesheet });
  const scripts = [
    ...options.scripts.map((src) => ({ src })),
    { type: 'module', src: base + 'oros.js' },
  ];
  const usedIslands = collectUsedIslands(html, options.islands);
  const seenLinks = new Set(links.map((item) => item.href));
  const seenScripts = new Set(scripts.map((item) => item.src));
  for (const island of usedIslands) {
    if (island.stylesheet && !seenLinks.has(island.stylesheet)) {
      seenLinks.add(island.stylesheet);
      links.push({ rel: 'stylesheet', href: island.stylesheet });
    }
    if (island.script && !seenScripts.has(island.script)) {
      seenScripts.add(island.script);
      scripts.push({ type: 'module', src: island.script });
    }
  }
  if (search) {
    links.push({ rel: 'stylesheet', href: base + 'pagefind/pagefind-component-ui.css' });
    scripts.push({ type: 'module', src: base + 'pagefind/pagefind-component-ui.js' });
  }
  if (origin) {
    links.push(
      { rel: 'canonical', href: canonicalUrl(options, href) },
      ...translations.map((item) => ({
        rel: 'alternate',
        hreflang: item.lang,
        href: canonicalUrl(options, item.href),
      })),
    );
  }
  // Only developer-provided header markup and the sanitized article cross the
  // trusted HTML boundary. All authored labels are escaped by Element.
  const identity = header ? header({ lang, title, href }) : Brand({ title: brand ?? '' });
  const switcher =
    languages.length > 1
      ? Languages({
          label: new Intl.DisplayNames([lang], { type: 'language' }).of(lang),
          content: trustedHtml(languages.join('')),
        })
      : languages.join('');
  const masthead = Header({
    identity: hash('sha256', identity).slice(0, 16),
    content: trustedHtml(
      [identity, search ? Search({ label: t('search') }) : '', switcher].join(''),
    ),
  });
  const content = Layout({
    labels: client,
    content: trustedHtml(
      [
        Chapters({
          chapters: t('pages'),
          pages: local.map((item) => ({
            ...item,
            current: item.href === href ? 'page' : undefined,
          })),
        }),
        !home && outline.length
          ? Outline({
              toc: t('toc'),
              outline: outline.map((item) => ({
                ...item,
                href: '#' + encodeURIComponent(item.id),
              })),
            })
          : '',
        Article({
          layout: home ? 'oros-home' : undefined,
          content: trustedHtml((hasHeading ? '' : Heading({ title })) + html),
        }),
        home
          ? ''
          : Neighbors({
              neighbors: t('neighbors'),
              adjacent: [-1, 1].flatMap((offset) => {
                const item = local[position + offset];
                return item ? [{ ...item, rel: offset < 0 ? 'prev' : 'next' }] : [];
              }),
            }),
      ].join(''),
    ),
  });
  const body = Skip({ label: t('skip') }) + masthead + (search ? Modal() : '') + content;
  // Element's wrapper owns the full document except the locale direction.
  return wrapInDocument(body, {
    title: brand ? title + ' · ' + brand : title,
    lang,
    meta: { description: page.description },
    links,
    scripts,
  }).replace(/(<html lang="[^"]*")>/, '$1 dir="' + dir + '">');
}

// Keep Vite in memory so the same ownership checks protect every emitted file.
async function buildTheme({ base = '/', theme }) {
  const [{ build }, { default: tailwind }] = await Promise.all([
    import('vite'),
    import('@tailwindcss/vite'),
  ]);
  const entry = join(import.meta.dirname, '../theme/oros.css');
  const input = theme ? { base: entry, theme } : { base: entry };
  const { output } = await build({
    base,
    configFile: false,
    publicDir: false,
    envDir: false,
    logLevel: 'error',
    plugins: [tailwind()],
    resolve: { alias: { 'oros-theme': entry } },
    build: {
      write: false,
      cssTarget: 'esnext',
      assetsInlineLimit: () => true,
      rolldownOptions: { input, output: { assetFileNames: '[name][extname]' } },
    },
  });
  return Object.keys(input)
    .map((name) => {
      const css = output.find((file) => file.type === 'asset' && file.fileName === name + '.css');
      if (!css) throw Error('Oros: Vite produced no CSS for ' + name);
      return css.source;
    })
    .join('\n');
}

export async function writeSite(articles, options) {
  const {
    output,
    base = '/',
    origin,
    assets,
    search,
    stylesheet,
    scripts = [],
    islands: rawIslands = [],
  } = options;
  checkBase(base);
  const islands = validateIslands(rawIslands, base);
  if (
    !Array.isArray(scripts) ||
    scripts.some(
      (src) =>
        typeof src !== 'string' ||
        !src.startsWith(base) ||
        !/^\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.js$/.test(src),
    )
  ) {
    throw Error('Oros: expected root-relative .js asset paths under base');
  }
  if (origin && (!/^https?:\/\//.test(origin) || new URL(origin).origin !== origin))
    throw Error('Oros: expected a site origin without a path');
  for (const [name, url] of Object.entries({ stylesheet, icon: options.icon })) {
    if (url && !['https:', 'http:'].includes(new URL(url, 'https://oros.invalid').protocol))
      throw Error('Oros: invalid ' + name + ' URL');
  }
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
  const locale = await siteLocale(options.labels);
  const files = new Map(
    pages.map((page) => [
      page.path.slice(1) + '.html',
      render(page, index, { ...options, base, scripts, islands }, locale(page.lang)),
    ]),
  );
  const state = '.oros-files.json';
  const html = [...files.values()];
  if (search) {
    const index = await searchFiles(files.keys(), (name) => files.get(name));
    for (const [name, data] of index.files) files.set('pagefind/' + name, data);
  }
  if (origin) {
    files.set(
      'sitemap.xml',
      sitemapXml(index.map(({ href }) => ({ loc: canonicalUrl(options, href) }))) + '\n',
    );
  }
  files.set('articles.json', JSON.stringify(index));
  const asset = (name) => readFile(new URL(name, import.meta.url));
  files.set('oros.js', await asset('../oros.js'));
  files.set('oros.css', await buildTheme(options));
  const pendingScripts = new Set(scripts);
  async function addAsset(name, source) {
    if (
      files.has(name) ||
      name === state ||
      /^(?:oros\.css$|pagefind(?:\/|$)|agent-docs(?:\/|\.json$))/.test(name) ||
      name.split('/').includes('..')
    )
      throw Error('Oros: conflicting asset ' + name);
    pendingScripts.delete(base + name);
    files.set(name, await readFile(source));
  }
  if (assets) {
    for (const entry of await readdir(assets, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const source = join(entry.parentPath, entry.name);
      const name = relative(assets, source).replaceAll('\\', '/');
      if (!entry.isFile()) throw Error('Oros: conflicting asset ' + name);
      await addAsset(name, source);
    }
  }
  for (const [name, source] of Object.entries(options.assetFiles ?? {})) {
    if (
      !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(name) ||
      !(source instanceof URL) ||
      source.protocol !== 'file:'
    )
      throw Error('Oros: invalid local asset ' + name);
    await addAsset(name, source);
  }

  if (pendingScripts.size)
    throw Error('Oros: missing script assets: ' + [...pendingScripts].join(', '));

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
