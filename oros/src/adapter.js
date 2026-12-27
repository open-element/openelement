import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fromHtml } from 'hast-util-from-html';
import { buildArticles } from './generator.js';
import { sitemapXml } from './application/sitemap.js';
import { indexSite } from './search.js';
import { emit } from './output.js';

const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

function attributeName(name) {
  if (name === 'className') return 'class';
  if (name === 'htmlFor') return 'for';
  if (/^(aria|data)[A-Z]/.test(name)) {
    return name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
  }
  return name;
}

/** Convert Oros's sanitized HTML tree to static JSX for the Router compiler. */
export function articleJsx(html, rewriteHref = (href) => href) {
  const tree = fromHtml(html, { fragment: true });
  function render(node) {
    if (node.type === 'text') return '{' + JSON.stringify(node.value) + '}';
    if (node.type === 'comment' || node.type === 'doctype') return '';
    if (node.type === 'root') return node.children.map(render).join('');
    if (node.type !== 'element' || !/^[a-z][a-z0-9.-]*$/i.test(node.tagName)) {
      throw Error('Oros: unsupported document node ' + node.type);
    }
    if (['script', 'iframe', 'object', 'embed'].includes(node.tagName.toLowerCase())) {
      throw Error('Oros: executable document element ' + node.tagName);
    }
    const attrs = Object.entries(node.properties)
      .flatMap(([key, value]) => {
        const name = attributeName(key);
        if (
          !/^[a-z_:][a-z0-9_:.-]*$/i.test(name) ||
          /^on/i.test(name) ||
          value == null ||
          value === false
        )
          return [];
        const normalized =
          name === 'href' && typeof value === 'string'
            ? rewriteHref(value)
            : Array.isArray(value)
              ? value.join(' ')
              : value;
        if (!['string', 'number', 'boolean'].includes(typeof normalized)) {
          throw Error('Oros: unsupported attribute ' + name);
        }
        return [' ' + name + '={' + JSON.stringify(normalized) + '}'];
      })
      .join('');
    if (voidTags.has(node.tagName)) return '<' + node.tagName + attrs + ' />';
    return (
      '<' +
      node.tagName +
      attrs +
      '>' +
      node.children.map(render).join('') +
      '</' +
      node.tagName +
      '>'
    );
  }
  return '<article data-pagefind-body="">' + render(tree) + '</article>';
}

/**
 * Connect an Oros content collection to the public Router adapter API.
 * Generated route modules are private build inputs under .openElement.
 * @param {{ input: string[], origin?: string, search?: boolean, mdx?: boolean | object,
 *   reservedIds?: string[], language?: (path: string) => string,
 *   mapPath?: (article: import('./generator.js').Article) => string,
 *   navigation?: Record<string, readonly { label: string, href: string, group: string }[]>,
 *   transformText?: (text: string) => string, notice?: (article: import('./generator.js').Article) => string | undefined,
 *   title?: string }} options
 * @returns {import('@openelement/router/vite').OpenElementAdapter}
 */
export function oros(options) {
  let articles = [];
  return {
    name: 'oros',
    vitePlugins() {
      if (!options.search) return [];
      return [
        {
          name: 'oros:development-search',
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
                    .map((article) => ({
                      title: article.title,
                      url: options.mapPath?.(article) ?? article.path,
                      score:
                        (article.title.toLowerCase().includes(query) ? 10 : 0) +
                        (article.html.toLowerCase().includes(query) ? 1 : 0),
                    }))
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
      const input = options.input.map((pattern) =>
        isAbsolute(pattern) ? pattern : resolve(ctx.root, pattern),
      );
      for (const pattern of input) {
        const prefix = pattern.split(/[*?{[]/, 1)[0];
        ctx.addWatchFile(prefix.endsWith('/') ? prefix : dirname(prefix));
      }
      articles = await buildArticles(input, {
        mdx: options.mdx ?? true,
        reservedIds: options.reservedIds,
        language: options.language,
        transformText: options.transformText,
        highlight: (_code, _language, escaped) => escaped,
      });
      const paths = new Map();
      const seen = new Set();
      for (const article of articles) {
        const path = options.mapPath?.(article) ?? article.path;
        if (!path.startsWith('/') || /[?#\\]/.test(path) || seen.has(path)) {
          throw Error('Oros: invalid or duplicate mapped route ' + path);
        }
        seen.add(path);
        paths.set(article.path.replace(/\.zh$/, '') + '|' + article.lang, path);
      }
      const folder = join(ctx.root, '.openElement', 'oros', 'routes');
      await mkdir(folder, { recursive: true });
      const routes = [];
      for (const article of articles) {
        const path = options.mapPath?.(article) ?? article.path;
        const name = createHash('sha256').update(article.path).digest('hex').slice(0, 20);
        const moduleId = join(folder, name + '.tsx');
        const head = {
          title: article.title,
          lang: article.lang,
          description: article.description,
          ...(options.origin ? { canonical: options.origin.replace(/\/$/, '') + path } : {}),
        };
        const rewriteHref = (href) => {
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
          const target = paths.get(key + '|' + lang);
          return target ? target + url.search + url.hash : href;
        };
        let content = articleJsx(article.html, rewriteHref);
        const notice = options.notice?.(article);
        if (notice)
          content =
            '<aside class="archive-notice">{' + JSON.stringify(notice) + '}</aside>' + content;
        const links = options.navigation?.[article.lang];
        if (links) {
          const groups = Map.groupBy(links, (link) => link.group);
          const nav = [...groups]
            .map(([group, items]) => {
              const links = items
                .map(
                  (item) =>
                    '<a href={' +
                    JSON.stringify(item.href) +
                    '}>' +
                    '{' +
                    JSON.stringify(item.label) +
                    '}</a>',
                )
                .join('');
              const heading = '{' + JSON.stringify(group) + '}';
              return group.startsWith('Beta 2')
                ? '<details><summary>' + heading + '</summary>' + links + '</details>'
                : '<section><h2>' + heading + '</h2>' + links + '</section>';
            })
            .join('');
          const other = article.lang === 'zh' ? 'en' : 'zh';
          const alternate = paths.get(article.path.replace(/\.zh$/, '') + '|' + other);
          content =
            '<div class="site-shell"><header><a href="/">{' +
            JSON.stringify(options.title ?? 'OpenElement') +
            '}</a>' +
            (alternate
              ? '<a href={' +
                JSON.stringify(alternate) +
                '}>{' +
                JSON.stringify(other === 'zh' ? '中文' : 'English') +
                '}</a>'
              : '') +
            '<doc-search></doc-search></header><div class="site-grid"><nav aria-label="Documentation">' +
            nav +
            '</nav><main>' +
            content +
            '</main></div></div>';
        }
        const source = [
          "import { definePage } from '@openelement/router';",
          'export function DocumentPage() { return ' + content + '; }',
          'export default definePage(DocumentPage, { head: ' + JSON.stringify(head) + ' });',
          '',
        ].join('\n');
        const previous = await readFile(moduleId, 'utf8').catch(() => undefined);
        if (previous !== source) await writeFile(moduleId, source);
        routes.push({ path, moduleId });
      }
      return routes;
    },
    async onBuildComplete(_ledger, outDir) {
      if (options.origin) {
        const origin = options.origin.replace(/\/$/, '');
        await emit(
          outDir,
          'sitemap.xml',
          sitemapXml(
            articles.map((article) => ({
              loc: origin + (options.mapPath?.(article) ?? article.path),
            })),
          ),
        );
      }
      if (options.search) await indexSite(outDir);
    },
  };
}
