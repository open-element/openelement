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
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { buildArticles, indexSite, type Article } from '@openelement/oros/generator';
import {
  isZhLang,
  publicUrlPath,
  SECTIONS,
  sectionHref,
  type NavItem,
  type PagerLink,
} from './navigation.ts';
import { pageHead } from './head.ts';
import { renderDocShell } from './site-html.ts';
import { classifySitePath, historicalText, mapSitePath, siteNavigation } from './site.ts';

const root = fileURLToPath(new URL('./', import.meta.url));
const HTML_PAGE = join(root, 'components/html-page.tsx');

interface NavGroup {
  readonly group: string;
  readonly items: readonly NavItem[];
}

function moduleSpecifier(fromFile: string, toFile: string): string {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/');
  return path.startsWith('.') ? path : './' + path;
}

function navGroups(lang: string): NavGroup[] {
  const groups = new Map<string, NavItem[]>();
  for (const item of siteNavigation()[lang] ?? []) {
    // Blog lives in the header and footer; the old docs sidebar has no BLOG
    // group (the article still uses `group: Blog` for its breadcrumb section).
    if (item.group === 'Blog' || item.group === '博客') continue;
    const list = groups.get(item.group) ?? [];
    list.push({ group: item.group, label: item.label, href: item.href });
    groups.set(item.group, list);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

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

/** Reuse the Oros adapter's path mapping for links inside article HTML. */
function hrefRewriter(
  article: Article,
  paths: ReadonlyMap<string, string>,
): (href: string) => string {
  return (href) => {
    if (/^(?:https?:|mailto:|#|\?)/i.test(href)) return href;
    const url = new URL(href, 'https://oros.invalid' + article.path + '.html');
    if (url.origin !== 'https://oros.invalid') return href;
    let key = decodeURIComponent(url.pathname)
      .replace(/\.(?:html|md)$/, '')
      .replace(/\/$/, '');
    let lang = article.lang;
    if (key.startsWith('/zh/')) {
      lang = 'zh';
      key = key.slice(3);
    }
    if (key.endsWith('.zh')) {
      lang = 'zh';
      key = key.slice(0, -3);
    }
    // Older docs linked the configuration section as `#middleware-use`; the
    // generated heading id is `middlewareuse` (and zh uses the same id).
    const hash =
      url.hash === '#middleware-use' && key.endsWith('/configuration')
        ? '#middlewareuse'
        : url.hash;
    const target = paths.get(key + '|' + lang);
    if (target) return target + url.search + hash;
    // Links inside archived Beta 2 guides that pointed at the retired site's
    // index routes; keep them useful instead of dead.
    const aliases: Record<string, string> = {
      '/docs': '/docs/',
      '/errors': '/errors/',
      '/changelog': '/changelog/',
      '/architecture': '/guides/migration/beta2/architecture/architecture/',
      '/reference': '/reference/',
      '/guides/updates/a-clearer-open-element-site': '/blog/a-clearer-open-element-site/',
    };
    const alias = aliases[key];
    if (alias) return (lang === 'zh' ? '/zh' : '') + alias + url.search + hash;
    // Any other site-root link is a page link: use the canonical trailing
    // slash so it never takes a redirect on the static host.
    if (href.startsWith('/') && !href.startsWith('//') && !/\.[a-z0-9]+(?:[?#]|$)/i.test(href)) {
      return publicUrlPath(url.pathname) + url.search + url.hash;
    }
    return href;
  };
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

function decodeAttribute(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** Rewrite authored Markdown links to the site's mapped article paths. */
function rewriteArticleHtml(article: Article, paths: ReadonlyMap<string, string>): string {
  const rewrite = hrefRewriter(article, paths);
  // Link rewriting is a template concern: never touch code samples (which may
  // legitimately contain href="..." text) while rewriting the article body.
  const rewriteLinks = (segment: string) =>
    segment.replace(/href="([^"]*)"/g, (match, raw: string) => {
      const href = decodeAttribute(raw);
      const next = rewrite(href);
      return next === href ? match : `href="${escapeAttribute(next)}"`;
    });
  let output = '';
  let cursor = 0;
  for (const block of article.html.matchAll(/<(pre|code)\b[\s\S]*?<\/\1>/gi)) {
    const index = block.index ?? 0;
    output += rewriteLinks(article.html.slice(cursor, index)) + block[0];
    cursor = index + block[0].length;
  }
  return output + rewriteLinks(article.html.slice(cursor));
}

function noticeFor(article: Article): string | undefined {
  if (!classifySitePath(article.path).archived) return undefined;
  return isZhLang(article.lang)
    ? 'Beta 2 历史文档。请先阅读 /zh/guides/migration。'
    : 'Archived Beta 2 documentation. See /guides/migration before using these examples.';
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
      const inputs = [
        join(root, 'content/**/*.md'),
        join(root, '../content/docs/**/*.md'),
        join(root, '../content/blog/**/*.md'),
      ].map((pattern) => (isAbsolute(pattern) ? pattern : resolve(ctx.root, pattern)));
      for (const pattern of inputs) {
        const prefix = pattern.split(/[*?{[]/, 1)[0]!;
        ctx.addWatchFile(prefix.endsWith('/') ? prefix : dirname(prefix));
      }
      articles = await buildArticles(inputs, {
        mdx: true,
        reservedIds: ['page-outline'],
        language: (path) => (path.endsWith('.zh') ? 'zh' : 'en'),
        transformText: historicalText,
        sectionAnchor: (lang, heading) =>
          lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`,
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
        const groups = navGroups(article.lang);
        const { group, archived } = classifySitePath(article.path);
        const sectionKey = archived ? 'guides' : group.toLowerCase();
        const section = SECTIONS.find((item) => item.key === sectionKey);
        // The manual landing is the root of the documentation itself, not a
        // child of "Start": its breadcrumb links back to /docs/.
        const isDocsLanding =
          !archived && article.path.replace(/\.zh$/, '').replace(/^\//, '') === 'docs';
        const sectionLabel = isDocsLanding
          ? isZhLang(article.lang)
            ? '手册'
            : 'Docs'
          : group === 'Blog'
            ? isZhLang(article.lang)
              ? '博客'
              : 'Blog'
            : archived
              ? isZhLang(article.lang)
                ? '指南'
                : 'Guides'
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
        const metaLine = isZhLang(article.lang)
          ? '适用于 1.0.0-beta.3 · 仓库基线'
          : 'Applies to 1.0.0-beta.3 · repository baseline';
        const data = {
          lang: article.lang,
          path,
          alternate: alternate ?? (article.lang === 'zh' ? '/' : '/zh/'),
          title: article.title,
          ...(lede ? { lede } : {}),
          metaLine,
          sectionLabel,
          sectionHref: sectionLink,
          html: rewriteArticleHtml(article, paths),
          outline: article.outline,
          ...(noticeFor(article) ? { notice: noticeFor(article) } : {}),
          ...(pager.prev ? { prev: pager.prev } : {}),
          ...(pager.next ? { next: pager.next } : {}),
        };
        // Archived Beta 2 pages share their titles with current chapters;
        // suffix only the document title so every <title> is unique while the
        // page H1 keeps the reader-facing chapter name.
        const headTitle = archived
          ? article.title + (isZhLang(article.lang) ? '（Beta 2 归档）' : ' (Beta 2 archive)')
          : article.title;
        const head = pageHead({
          title: headTitle,
          lang: article.lang,
          description: article.description || article.title,
          path,
        });
        const body = renderDocShell({
          lang: article.lang,
          path,
          alternate: data.alternate,
          title: article.title,
          ...(lede ? { lede } : {}),
          metaLine,
          sectionLabel: data.sectionLabel,
          sectionHref: data.sectionHref,
          navGroups: groups,
          html: data.html,
          outline: article.outline,
          ...(data.notice ? { notice: data.notice } : {}),
          ...(data.prev ? { prev: data.prev } : {}),
          ...(data.next ? { next: data.next } : {}),
        });
        const source = [
          "import { trustedHtml } from '@openelement/element';",
          'import HtmlPage from ' + JSON.stringify(moduleSpecifier(moduleId, HTML_PAGE)) + ';',
          'export const head = ' + JSON.stringify(head) + ';',
          'export default function DocumentPage() {',
          '  const props = { body: trustedHtml(' + JSON.stringify(body) + ') };',
          '  return <HtmlPage {...props} />;',
          '}',
          '',
        ].join('\n');
        const previous = await readFile(moduleId, 'utf8').catch(() => undefined);
        if (previous !== source) await writeFile(moduleId, source);
        routes.push({ path: routePath, moduleId });
      }
      return routes;
    },
    async onBuildComplete(_ledger, outDir) {
      await indexSite(outDir);
    },
  };
}
