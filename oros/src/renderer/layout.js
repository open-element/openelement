import { sitemapXml } from '../application/sitemap.ts';
import { rssXml } from '../application/feed.ts';
import { checkOutput, emit } from '../output.js';
import { escapeAttr, trustedHtml, wrapInDocument } from '@openelement/element/html';
import { hash } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBase, cleanPath } from '../paths.js';
import { siteLocale } from './locale.js';
import { searchFiles } from '../search.js';
import { collectUsedIslands, validateIslands } from '../islands.js';

import {
  Skip,
  Header,
  Brand,
  TopNav,
  PostDate,
  PostTags,
  PostMeta,
  PostSummary,
  PostFeedItem,
  PostFeed,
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

const THEME_ASSET = 'oros-theme.css';
const EARLY_SCRIPT = 'oros-early.js';
// Tiny same-origin classic head script. It marks the root before the body
// paints so the mobile chapter list starts collapsed from the first frame
// without inline script or a `scripting` media query. If the client has not
// enhanced `.oros-pages` within 4 seconds (blocked/failed scripts), the class
// is removed again and the native `<details>` disclosure stays usable.
const EARLY_SCRIPT_SOURCE = `(function () {
  var root = document.documentElement;
  root.classList.add('oros-js');
  setTimeout(function () {
    if (!document.querySelector('.oros-pages.enhanced')) root.classList.remove('oros-js');
  }, 4000);
})();
`;
const DEFAULT_THEME_ENTRY = fileURLToPath(new URL('../theme/theme.css', import.meta.url));
// A tiny inline favicon keeps `/favicon.ico` from 404ing on sites that do not
// configure `icon` (notably the starter) without adding a network request.
const DEFAULT_ICON =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#404fe2"/><path d="M9 8h14v16H9z" fill="#fff"/><path d="M12 12h8M12 16h8M12 20h5" stroke="#404fe2" stroke-width="1.6" stroke-linecap="round"/></svg>',
  );

function scriptAssetSrc(entry) {
  if (typeof entry === 'string') return entry;
  if (
    entry &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    Object.keys(entry).every((key) => key === 'src' || key === 'defer') &&
    (entry.defer === undefined || typeof entry.defer === 'boolean') &&
    typeof entry.src === 'string'
  )
    return entry.src;
  return null;
}

function normalizeScripts(scripts) {
  return scripts.map((entry) =>
    typeof entry === 'string'
      ? { src: entry }
      : { src: entry.src, ...(entry.defer ? { defer: true } : {}) },
  );
}

function canonicalUrl({ origin, cleanCanonicalUrls }, href) {
  return origin + (cleanCanonicalUrls ? cleanPath(href) : href);
}

function resolveSocialImage(image, { origin, base }) {
  if (!image) return undefined;
  if (/^https?:\/\//.test(image)) return image;
  if (image.startsWith('/') && !image.startsWith('//') && !image.includes('..')) {
    return origin ? origin + image : image;
  }
  throw Error(
    `Oros: invalid social image URL ${JSON.stringify(image)} (use https:// or ${base}...)`,
  );
}

function render(page, index, options, locale, datedPosts) {
  const { title, lang, href, outline, html, hasHeading, group } = page;
  const {
    title: brand,
    header,
    origin,
    base,
    stylesheet,
    search,
    icon,
    headScripts = [],
    fontPreloads = [],
    colorScheme,
    nav,
    feedHref,
    feedTitle,
  } = options;
  const { t, dir, client } = locale;
  const layoutKind = page.metadata.layout;
  const home = layoutKind === 'home';
  const post = layoutKind === 'post';
  const list = layoutKind === 'list';
  const standalone = home || post || list;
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
  // The built-in Basecoat theme is the default; `theme: false` opts out.
  const links = options.theme === false ? [] : [{ rel: 'stylesheet', href: base + THEME_ASSET }];
  links.push({ rel: 'icon', href: icon ?? DEFAULT_ICON });
  if (stylesheet) links.push({ rel: 'stylesheet', href: stylesheet });
  const scripts = [...normalizeScripts(options.scripts), { type: 'module', src: base + 'oros.js' }];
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
  if (search && search !== 'lazy') {
    links.push({ rel: 'stylesheet', href: base + 'pagefind/pagefind-component-ui.css' });
    scripts.push({ type: 'module', src: base + 'pagefind/pagefind-component-ui.js' });
  }
  const feedHead = feedHref
    ? `<link rel="alternate" type="application/rss+xml" title="${escapeAttr(feedTitle ?? brand ?? 'RSS')}" href="${escapeAttr(feedHref)}">`
    : '';
  // The default theme emits a tiny early helper before any site-declared
  // classic scripts. Both are external same-origin files; no inline script is
  // emitted, so a strict script-src CSP stays satisfied. `theme: false` opts
  // out of the default theme and its helper.
  const earlyHeadScripts = options.theme === false ? [] : [base + EARLY_SCRIPT];
  const allHeadScripts = [...earlyHeadScripts, ...headScripts];
  const headScriptTags = allHeadScripts
    .map((src) => `<script src="${escapeAttr(src)}"></script>`)
    .join('\n  ');
  // Font preloads give the browser the woff2 files before layout so a stored
  // webfont cannot reflow the first painted page. They are plain link tags,
  // not inline script, so a strict script-src CSP stays satisfied.
  const fontPreloadTags = fontPreloads
    .map(
      (href) =>
        `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="${escapeAttr(href)}">`,
    )
    .join('\n  ');
  const headExtras = [feedHead, fontPreloadTags, headScriptTags].filter(Boolean).join('\n  ');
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
  const socialImage = resolveSocialImage(page.metadata.image ?? options.image, { origin, base });
  const metaTags = [
    ...(colorScheme ? [{ name: 'color-scheme', content: colorScheme }] : []),
    { property: 'og:title', content: title },
    { property: 'og:description', content: page.description },
    { property: 'og:type', content: post ? 'article' : 'website' },
    ...(brand ? [{ property: 'og:site_name', content: brand }] : []),
    ...(origin ? [{ property: 'og:url', content: canonicalUrl(options, href) }] : []),
    ...(socialImage
      ? [
          { property: 'og:image', content: socialImage },
          { name: 'twitter:card', content: 'summary_large_image' },
          { name: 'twitter:title', content: title },
          { name: 'twitter:description', content: page.description },
          { name: 'twitter:image', content: socialImage },
        ]
      : [
          { name: 'twitter:card', content: 'summary' },
          { name: 'twitter:title', content: title },
          { name: 'twitter:description', content: page.description },
        ]),
  ];
  // Only developer-provided header markup and the sanitized article cross the
  // trusted HTML boundary. All authored labels are escaped by Element.
  const identity = header ? header({ lang, title, href }) : Brand({ title: brand ?? '' });
  const topNav =
    Array.isArray(nav) && nav.length
      ? TopNav({
          label: t('pages'),
          items: nav.map((item) => ({
            label: item.label,
            href: item.href,
            current:
              cleanPath(item.href) === cleanPath(href) || item.href === href ? 'page' : undefined,
          })),
        })
      : '';
  const switcher =
    languages.length > 1
      ? Languages({
          label: new Intl.DisplayNames([lang], { type: 'language' }).of(lang),
          content: trustedHtml(languages.join('')),
        })
      : languages.join('');
  const masthead = Header({
    identity: hash('sha256', identity + topNav).slice(0, 16),
    content: trustedHtml(
      [identity, topNav, search ? Search({ label: t('search') }) : '', switcher].join(''),
    ),
  });
  const postMetaHtml =
    post && (page.metadata.date || page.metadata.tags?.length)
      ? PostMeta({
          content: trustedHtml(
            [
              page.metadata.date ? PostDate({ date: page.metadata.date }) : '',
              page.metadata.tags?.length
                ? PostTags({ tags: page.metadata.tags.map((name) => ({ name })) })
                : '',
            ].join(''),
          ),
        })
      : '';
  const feedItemsHtml = list
    ? PostFeed({
        content: trustedHtml(
          datedPosts
            .filter(
              (item) =>
                item.lang === lang &&
                item.href !== href &&
                (!page.metadata.collection || item.path.startsWith(page.metadata.collection)),
            )
            .map((item) =>
              PostFeedItem({
                href: item.href,
                title: item.title,
                meta: trustedHtml(
                  [
                    item.metadata.date ? PostDate({ date: item.metadata.date }) : '',
                    item.description ? PostSummary({ text: item.description }) : '',
                    item.metadata.tags?.length
                      ? PostTags({ tags: item.metadata.tags.map((name) => ({ name })) })
                      : '',
                  ].join(''),
                ),
              }),
            )
            .join(''),
        ),
      })
    : '';
  const articleLayoutClass = home
    ? 'oros-home'
    : post
      ? 'oros-post'
      : list
        ? 'oros-list'
        : undefined;
  const content = Layout({
    labels: client,
    content: trustedHtml(
      [
        standalone
          ? ''
          : Chapters({
              chapters: t('pages'),
              pages: local.map((item) => ({
                ...item,
                current: item.href === href ? 'page' : undefined,
              })),
            }),
        !standalone && outline.length
          ? Outline({
              toc: t('toc'),
              outline: outline.map((item) => ({
                ...item,
                href: '#' + encodeURIComponent(item.id),
              })),
            })
          : '',
        Article({
          layout: articleLayoutClass,
          content: trustedHtml(
            (hasHeading ? '' : Heading({ title })) + postMetaHtml + html + feedItemsHtml,
          ),
        }),
        home || list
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
  const document = wrapInDocument(body, {
    title: brand ? title + ' · ' + brand : title,
    lang,
    meta: { description: page.description, tags: metaTags },
    links,
    headExtras,
    allowHeadExtrasScripts: allHeadScripts.length > 0,
    scripts,
  }).replace(/(<html lang="[^"]*")>/, '$1 dir="' + dir + '">');
  // Trusted site hook for decorating generated markup (for example adding a
  // component-library class to Markdown output that authors do not write by
  // hand). Build-time code only; Oros never accepts it from page content.
  return options.decorateHtml
    ? options.decorateHtml(document, {
        path: page.path,
        href,
        lang,
        title,
        description: page.description,
      })
    : document;
}

// Compile the active theme entry: the built-in default unless the site overrides it.
async function buildTheme({ base = '/', theme }) {
  const [{ build }, { default: tailwind }] = await Promise.all([
    import('vite'),
    import('@tailwindcss/vite'),
  ]);
  const name = 'oros-theme';
  const input = { [name]: resolve(theme) };
  const { output } = await build({
    base,
    configFile: false,
    publicDir: false,
    envDir: false,
    logLevel: 'error',
    plugins: [tailwind()],
    build: {
      write: false,
      cssTarget: 'esnext',
      assetsInlineLimit: () => true,
      rolldownOptions: { input, output: { assetFileNames: '[name][extname]' } },
    },
  });
  const css = output.find((file) => file.type === 'asset' && file.fileName === name + '.css');
  if (!css) throw Error('Oros: Vite produced no CSS for theme ' + theme);
  return css.source;
}

export async function writeSite(articles, options) {
  const {
    output,
    base = '/',
    origin,
    assets,
    search,
    stylesheet,
    theme,
    scripts = [],
    headScripts = [],
    fontPreloads = [],
    colorScheme,
    islands: rawIslands = [],
    feed = false,
    drafts = false,
  } = options;
  checkBase(base);
  if (search !== undefined && typeof search !== 'boolean' && search !== 'lazy')
    throw Error("Oros: search must be true, false or 'lazy'");
  if (colorScheme !== undefined && !['light', 'dark', 'light dark'].includes(colorScheme))
    throw Error("Oros: colorScheme must be 'light', 'dark' or 'light dark'");
  if (options.decorateHtml !== undefined && typeof options.decorateHtml !== 'function')
    throw Error('Oros: decorateHtml must be a function');
  if (theme !== undefined && theme !== false && (typeof theme !== 'string' || !theme))
    throw Error('Oros: theme must be false or a path to a local CSS file');
  const effectiveColorScheme = colorScheme ?? (theme === false ? undefined : 'light dark');
  const islands = validateIslands(rawIslands, base);
  const feedConfig = feed
    ? {
        path: typeof feed === 'object' && feed.path ? feed.path : 'rss.xml',
        title: typeof feed === 'object' && feed.title ? feed.title : (options.title ?? 'RSS'),
        description:
          typeof feed === 'object' && feed.description
            ? feed.description
            : (options.title ?? 'Latest posts'),
      }
    : null;
  if (feedConfig) {
    if (!origin) throw Error('Oros: feed requires site origin');
    if (!/^[a-zA-Z0-9._-]+\.xml$/.test(feedConfig.path)) {
      throw Error('Oros: invalid feed path ' + JSON.stringify(feedConfig.path));
    }
  }
  const scriptPaths = Array.isArray(scripts) ? scripts.map(scriptAssetSrc) : null;
  if (
    !scriptPaths ||
    scriptPaths.some(
      (src) =>
        typeof src !== 'string' ||
        !src.startsWith(base) ||
        !/^\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.js$/.test(src),
    )
  ) {
    throw Error('Oros: expected root-relative .js asset paths under base');
  }
  if (
    !Array.isArray(headScripts) ||
    headScripts.some(
      (src) =>
        typeof src !== 'string' ||
        !src.startsWith(base) ||
        !/^\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.js$/.test(src),
    )
  ) {
    throw Error('Oros: expected root-relative .js head script paths under base');
  }
  if (
    !Array.isArray(fontPreloads) ||
    fontPreloads.some(
      (src) =>
        typeof src !== 'string' ||
        !src.startsWith(base) ||
        !/^\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.woff2$/.test(src),
    )
  ) {
    throw Error('Oros: expected root-relative .woff2 font preload paths under base');
  }
  if (origin && (!/^https?:\/\//.test(origin) || new URL(origin).origin !== origin))
    throw Error('Oros: expected a site origin without a path');
  for (const [name, url] of Object.entries({ stylesheet, icon: options.icon })) {
    if (url && !['https:', 'http:'].includes(new URL(url, 'https://oros.invalid').protocol))
      throw Error('Oros: invalid ' + name + ' URL');
  }
  const groups = new Set();
  const visibleArticles = drafts ? articles : articles.filter((item) => !item.metadata.draft);
  const pages = visibleArticles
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
  const datedPosts = pages
    .filter((item) => typeof item.metadata.date === 'string')
    .sort((a, b) =>
      a.metadata.date < b.metadata.date ? 1 : a.metadata.date > b.metadata.date ? -1 : 0,
    );
  const index = pages.map(({ href, title, lang, outline, group }) => ({
    href,
    title,
    lang,
    outline,
    group,
  }));
  const locale = await siteLocale(options.labels);
  const feedHref = feedConfig ? base + feedConfig.path : undefined;
  const files = new Map(
    pages.map((page) => [
      page.path.slice(1) + '.html',
      render(
        page,
        index,
        {
          ...options,
          colorScheme: effectiveColorScheme,
          base,
          scripts,
          islands,
          feedHref,
          feedTitle: feedConfig?.title,
        },
        locale(page.lang),
        datedPosts,
      ),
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
  if (feedConfig && origin) {
    files.set(
      feedConfig.path,
      rssXml({
        title: feedConfig.title,
        description: feedConfig.description,
        siteUrl: origin + base,
        feedUrl: origin + base + feedConfig.path,
        items: datedPosts.map((item) => ({
          title: item.title,
          link: canonicalUrl(options, item.href),
          description: item.description,
          date: item.metadata.date,
          tags: item.metadata.tags,
        })),
      }),
    );
  }
  files.set('articles.json', JSON.stringify(index));
  const asset = (name) => readFile(new URL(name, import.meta.url));
  files.set('oros.js', await asset('../oros.js'));
  if (theme !== false) {
    files.set(EARLY_SCRIPT, EARLY_SCRIPT_SOURCE);
    files.set(THEME_ASSET, await buildTheme({ base, theme: theme ?? DEFAULT_THEME_ENTRY }));
  }
  const pendingScripts = new Set([...scriptPaths, ...headScripts]);
  const pendingPreloads = new Set(fontPreloads);
  async function addAsset(name, source) {
    if (
      files.has(name) ||
      name === state ||
      /^(?:oros-theme\.css$|pagefind(?:\/|$)|agent-docs(?:\/|\.json$))/.test(name) ||
      name.split('/').includes('..')
    )
      throw Error('Oros: conflicting asset ' + name);
    pendingScripts.delete(base + name);
    pendingPreloads.delete(base + name);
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
  if (pendingPreloads.size)
    throw Error('Oros: missing font preload assets: ' + [...pendingPreloads].join(', '));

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
