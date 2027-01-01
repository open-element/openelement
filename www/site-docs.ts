/**
 * The site documentation adapter.
 *
 * Oros remains the content engine: `buildArticles` reads the Markdown
 * collections, sanitizes them, builds the bilingual outline/metadata and
 * `indexSite` writes the Pagefind index. The adapter owns only the site's
 * template: each article becomes a direct page module rendered through the
 * shared `DocPage` shell, so header/footer/navigation, the exact language
 * alternate and the active sidebar row are authored once in TSX rather than
 * inherited from Oros's fixed standalone shell.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { buildArticles, indexSite, type Article } from '@openelement/oros/generator';
import { rssXml } from '../oros/src/application/feed.ts';
import {
  editPageHref,
  headerNavItems,
  isZhLang,
  publicUrlPath,
  railItems,
  SECTIONS,
  sectionHref,
  type PagerLink,
} from './navigation.ts';
import { pageHead, SITE_NAME, SITE_ORIGIN } from './head.ts';
import { RELEASES, SITE_RELEASE } from './releases.ts';
import {
  moduleSpecifier,
  navGroups,
  propsSource,
  SITE_HTML,
  writeServerPageModule,
} from './site-module.ts';
import { classifySitePath, mapSitePath, siteNavigation } from './site.ts';

const root = fileURLToPath(new URL('./', import.meta.url));

type NavGroup = ReturnType<typeof navGroups>[number];

function pagerFor(
  groups: readonly NavGroup[],
  path: string,
): { prev?: PagerLink; next?: PagerLink } {
  for (const group of groups) {
    const index = group.items.findIndex((item) => item.href === path);
    if (index === -1) continue;
    const prev = group.items[index - 1];
    const next = group.items[index + 1];
    return {
      ...(prev ? { prev: { href: prev.href, label: prev.label } } : {}),
      ...(next ? { next: { href: next.href, label: next.label } } : {}),
    };
  }
  return {};
}

/** Known public routes for every generated site page, used to validate link rewrites. */
function knownSiteRoutes(): Set<string> {
  const routes = new Set<string>(['/docs/', '/zh/docs/']);
  for (const lang of ['en', 'zh'] as const)
    for (const item of siteNavigation()[lang] ?? []) routes.add(publicUrlPath(item.href));
  return routes;
}

/** Wrap each rendered Markdown table in a keyboard-scrollable group wrapper. */
function wrapArticleTables(html: string, lang: string): string {
  const label = isZhLang(lang) ? '可横向滚动的表格' : 'Scrollable table';
  return html.replace(
    /<table\b[\s\S]*?<\/table>/gi,
    (table) =>
      `<div class="oe-table-wrap" tabindex="0" role="group" aria-label="${label}">${table}</div>`,
  );
}

/**
 * Resolve Markdown links on the Oros AST, before HTML serialization. The site
 * owns only this locale/IA policy; the generic AST pass (and code-sample
 * safety) belongs to Oros's `normalizeHref(href, { path, lang })` contract.
 */
function resolveSiteHref(
  href: string,
  context: { path: string; lang: string },
  knownRoutes: ReadonlySet<string>,
): string {
  if (/^(?:https?:|mailto:|#|\?)/i.test(href)) return href;
  const url = new URL(href, 'https://oros.invalid' + context.path + '.html');
  if (url.origin !== 'https://oros.invalid') return href;
  let key = decodeURIComponent(url.pathname)
    .replace(/\.(?:html|md)$/, '')
    .replace(/\/$/, '');
  let lang = context.lang;
  if (key.startsWith('/zh/')) {
    lang = 'zh';
    key = key.slice(3);
  }
  if (key.endsWith('.zh')) {
    lang = 'zh';
    key = key.slice(0, -3);
  }
  if (key && key !== '/') {
    const articlePath = (key.startsWith('/') ? key : '/' + key) + (lang === 'zh' ? '.zh' : '');
    const target = publicUrlPath(mapSitePath(articlePath, lang));
    if (knownRoutes.has(target)) return target + url.search + url.hash;
  }
  // Any other site-root link is a page link: use the canonical trailing slash
  // so it never takes a redirect on the static host.
  if (href.startsWith('/') && !href.startsWith('//') && !/\.[a-z0-9]+(?:[?#]|$)/i.test(href)) {
    return publicUrlPath(url.pathname) + url.search + url.hash;
  }
  return href;
}

export function siteDocs(): OpenElementAdapter {
  let articles: Article[] = [];
  return {
    name: 'site-docs',
    vitePlugins() {
      return [
        {
          name: 'site-docs:development-search',
          configureServer(server) {
            server.middlewares.use((request, response, next) => {
              const url = new URL(request.url ?? '/', 'http://localhost');
              if (url.pathname !== '/__oros/search') return next();
              if (request.method !== 'GET') {
                response.writeHead(405, { Allow: 'GET' }).end();
                return;
              }
              const query = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 200);
              const lang = url.searchParams.get('lang');
              const results = query
                ? articles
                    .filter((article) => !lang || article.lang === lang)
                    .map((article) => {
                      const title = article.title;
                      return {
                        title,
                        url: mapSitePath(article.path, article.lang),
                        score:
                          (title.toLowerCase().includes(query) ? 10 : 0) +
                          (article.html.toLowerCase().includes(query) ? 1 : 0),
                      };
                    })
                    .filter((item) => item.score > 0)
                    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
                    .slice(0, 12)
                : [];
              response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              response.end(JSON.stringify(results));
            });
          },
        },
      ];
    },
    async virtualRoutes(ctx) {
      const inputs = [join(root, 'content/**/*.md')].map((pattern) =>
        isAbsolute(pattern) ? pattern : resolve(ctx.root, pattern),
      );
      for (const pattern of inputs) {
        const prefix = pattern.split(/[*?{[]/, 1)[0]!;
        ctx.addWatchFile(prefix.endsWith('/') ? prefix : dirname(prefix));
      }
      const knownRoutes = knownSiteRoutes();
      articles = await buildArticles(inputs, {
        // All configured inputs are `.md`; keep MDX opt-in off (trusted
        // build-time content must be explicitly enabled, not inherited).
        mdx: false,
        reservedIds: ['page-outline'],
        language: (path) => (path.endsWith('.zh') ? 'zh' : 'en'),
        sectionAnchor: (lang, heading) =>
          lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`,
        normalizeHref: (href, context) => resolveSiteHref(href, context, knownRoutes),
      });

      const paths = new Map<string, string>();
      for (const article of articles) {
        const path = publicUrlPath(mapSitePath(article.path, article.lang));
        paths.set(article.path.replace(/\.zh$/, '') + '|' + article.lang, path);
      }

      const folder = join(root, '.openElement', 'site-docs', 'routes');
      await mkdir(folder, { recursive: true });
      const routes = [];
      for (const article of articles) {
        const routePath = mapSitePath(article.path, article.lang);
        const path = publicUrlPath(routePath);
        const other = article.lang === 'zh' ? 'en' : 'zh';
        const alternate = paths.get(article.path.replace(/\.zh$/, '') + '|' + other);
        const name = createHash('sha256').update(article.path).digest('hex').slice(0, 20);
        const moduleId = join(folder, name + '.tsx');
        const groups = navGroups(article.lang, path);
        const { group } = classifySitePath(article.path);
        const section = SECTIONS.find((item) => item.key === group.toLowerCase());
        // The manual landing is the root of the documentation itself, not a
        // child of "Start": its breadcrumb links back to /docs/.
        const isDocsLanding = article.path.replace(/\.zh$/, '').replace(/^\//, '') === 'docs';
        const sectionLabel = isDocsLanding
          ? isZhLang(article.lang)
            ? '手册'
            : 'Docs'
          : group === 'Blog'
            ? isZhLang(article.lang)
              ? '博客'
              : 'Blog'
            : section!.label[article.lang === 'zh' ? 'zh' : 'en'];
        const sectionLink = isDocsLanding
          ? sectionHref('/docs/', article.lang)
          : group === 'Blog'
            ? sectionHref('/blog/', article.lang)
            : sectionHref(section!.href, article.lang);
        const pager = pagerFor(groups, path);
        const lede =
          typeof article.metadata.lede === 'string' && article.metadata.lede.trim()
            ? article.metadata.lede.trim()
            : undefined;
        const zh = isZhLang(article.lang);
        const metaLine = zh ? `版本 ${SITE_RELEASE}` : `Version ${SITE_RELEASE}`;
        const isBlogArticle = group === 'Blog';
        const canonical = SITE_ORIGIN + path;
        const structuredData = isBlogArticle
          ? [
              {
                '@context': 'https://schema.org',
                '@type': 'TechArticle',
                headline: article.title,
                description: article.description || article.title,
                inLanguage: zh ? 'zh-CN' : 'en',
                url: canonical,
                mainEntityOfPage: canonical,
                datePublished:
                  typeof article.metadata.date === 'string'
                    ? article.metadata.date
                    : RELEASES.verifiedAt,
                dateModified:
                  typeof article.metadata.date === 'string'
                    ? article.metadata.date
                    : RELEASES.verifiedAt,
                author: { '@type': 'Organization', name: SITE_NAME },
                publisher: { '@type': 'Organization', name: SITE_NAME },
              },
              {
                '@context': 'https://schema.org',
                '@type': 'BreadcrumbList',
                itemListElement: [
                  {
                    '@type': 'ListItem',
                    position: 1,
                    name: zh ? '博客' : 'Blog',
                    item: SITE_ORIGIN + sectionHref('/blog/', article.lang),
                  },
                  { '@type': 'ListItem', position: 2, name: article.title, item: canonical },
                ],
              },
            ]
          : undefined;
        const outline = article.outline;
        const rail = railItems(outline, article.lang);
        const head = pageHead({
          title: article.title,
          lang: article.lang,
          description: article.description || article.title,
          path,
          ...(isBlogArticle ? { ogType: 'article' as const } : {}),
          ...(structuredData === undefined ? {} : { structuredData }),
        });
        const props = propsSource(
          {
            lang: article.lang,
            path,
            alternate: alternate ?? (article.lang === 'zh' ? '/' : '/zh/'),
            title: article.title,
            ...(lede ? { lede } : {}),
            metaLine,
            sectionLabel,
            sectionHref: sectionLink,
            navGroups: groups,
            headerItems: headerNavItems(article.lang, path),
            rail,
            showRail: outline.length > 0,
            showPager: Boolean(pager.prev || pager.next),
            editHref: editPageHref('www/content/' + article.path.replace(/^\//, '') + '.md'),
            ...(pager.prev ? { prevHref: pager.prev.href, prevLabel: pager.prev.label } : {}),
            ...(pager.next ? { nextHref: pager.next.href, nextLabel: pager.next.label } : {}),
          },
          { body: wrapArticleTables(article.html, article.lang) },
        );
        await writeServerPageModule(moduleId, {
          componentName: 'DocumentPage',
          imports: [
            "import { trustedHtml } from '@openelement/element';",
            `import DocShell from ${JSON.stringify(moduleSpecifier(moduleId, SITE_HTML))};`,
          ],
          head,
          propsSource: props,
          render: '<DocShell {...props} />',
        });
        routes.push({ path: routePath, moduleId });
      }
      return routes;
    },
    async onBuildComplete(_ledger, outDir) {
      // Pass 1 of a two-pass build only measures the site; the final pass
      // indexes the finished dist-public tree once.
      if (process.env.OE_SITE_SKIP_INDEX === '1') return;
      const blog = articles.filter((article) => classifySitePath(article.path).group === 'Blog');
      if (blog.length > 0) {
        const feed = rssXml({
          title: 'openElement Blog',
          description:
            'Notes on building openElement: browser-native pages, islands and the site itself.',
          siteUrl: SITE_ORIGIN + '/blog/',
          feedUrl: SITE_ORIGIN + '/blog/rss.xml',
          items: blog.map((article) => ({
            title: article.title,
            link: SITE_ORIGIN + publicUrlPath(mapSitePath(article.path, article.lang)),
            description:
              typeof article.metadata.lede === 'string' && article.metadata.lede.trim()
                ? article.metadata.lede.trim()
                : article.description || article.title,
            date:
              typeof article.metadata.date === 'string'
                ? article.metadata.date
                : RELEASES.verifiedAt,
            tags: [article.lang === 'zh' ? 'zh' : 'en'],
          })),
        });
        await mkdir(join(outDir, 'blog'), { recursive: true });
        await writeFile(join(outDir, 'blog/rss.xml'), feed);
      }
      await indexSite(outDir);
    },
  };
}
