import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  isSafeAttributeName,
  unsafeUrlSchemeAttribute,
} from '@openelement/element/internal/security';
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

// Document content may not carry executable, metadata, hiding, foreign-content,
// raw-text or form/embedding elements: these either run script, rewrite
// document-wide URL resolution (`base`), load remote resources (`link`, `meta`,
// `fencedframe`, `bgsound`), open a second parsing context (`svg`, `math`,
// `template`) or swallow the rest of the document (`plaintext`, `xmp`,
// `noembed`, `noframes`). Ordinary Markdown output never needs them.
const unsafeElements = new Set([
  'applet',
  'base',
  'bgsound',
  'embed',
  'fencedframe',
  'form',
  'frame',
  'frameset',
  'iframe',
  'isindex',
  'link',
  'listing',
  'math',
  'meta',
  'noembed',
  'noframes',
  'noscript',
  'object',
  'plaintext',
  'portal',
  'script',
  'style',
  'svg',
  'template',
  'xmp',
]);

// URL-carrying attributes screened before any markup reaches the compiler.
// The value judgment is the shared protocol predicate (entity decoding and
// control-character stripping included) instead of a second scheme regex.
const urlAttributes = new Set([
  'action',
  'background',
  'cite',
  'data',
  'formaction',
  'href',
  'icon',
  'imagesrcset',
  'longdesc',
  'manifest',
  'ping',
  'poster',
  'src',
  'srcset',
  'xlink:href',
]);

// property-information gives hast properties camelCase names. Emit the HTML
// spelling the browser parses: `httpEquiv` → `http-equiv`, `xLinkHref` →
// `xlink:href`; everything else folds to its canonical lowercase attribute
// name (`tabIndex` → `tabindex`, `srcSet` → `srcset`).
const attributeNames = {
  acceptCharset: 'accept-charset',
  className: 'class',
  htmlFor: 'for',
  httpEquiv: 'http-equiv',
  xLinkActuate: 'xlink:actuate',
  xLinkArcrole: 'xlink:arcrole',
  xLinkHref: 'xlink:href',
  xLinkRole: 'xlink:role',
  xLinkShow: 'xlink:show',
  xLinkTitle: 'xlink:title',
  xLinkType: 'xlink:type',
  xmlBase: 'xml:base',
  xmlLang: 'xml:lang',
  xmlSpace: 'xml:space',
  xmlnsXLink: 'xmlns:xlink',
};

function attributeName(name) {
  if (Object.hasOwn(attributeNames, name)) return attributeNames[name];
  // property-information models ARIA attributes as `aria` + PascalCase; the
  // HTML spelling lowercases the suffix after the `aria-` prefix
  // (`ariaLabelledBy` -> `aria-labelledby`), not word-by-word kebab.
  if (/^aria[A-Z]/.test(name)) return 'aria-' + name.slice(4).toLowerCase();
  if (/^data[A-Z]/.test(name)) {
    return name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
  }
  return name.toLowerCase();
}

function urlCandidates(name, value) {
  const texts = (Array.isArray(value) ? value : [value]).map((part) => String(part));
  if (name === 'srcset' || name === 'imagesrcset') {
    return texts.flatMap((text) =>
      text.split(',').map((candidate) => candidate.trim().split(/\s+/)[0] ?? ''),
    );
  }
  if (name === 'ping') {
    return texts.flatMap((text) => text.trim().split(/\s+/).filter(Boolean));
  }
  return texts;
}

// Inline CSS can beacon or load remote resources without script execution.
// Fold comments and CSS escapes so `u\72l(...)`, `@im/**\/port` and the
// string-URL forms `image-set(...)` / `image(...)` / `src(...)` /
// `cross-fade(...)` cannot evade the check. Prefixed spellings such as
// `-webkit-image-set(...)` and `-moz-element(...)` contain the unprefixed
// names below. `attr(...)` can synthesize a URL from an element attribute in
// modern CSS, so it is refused alongside the resource-loading functions.
// Benign declarations such as `color:red` stay available to explicitly
// MDX-trusted content.
//
// Comment stripping must follow CSS string rules: a quoted `"/*"` is data,
// not the start of a comment. Blindly deleting `/* ... */` lets a quoted
// comment opener swallow a real `url(...)` declaration and evade the check.
function stripCssComments(css) {
  let out = '';
  let quote = '';
  let escaped = false;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    const next = css[index + 1];
    if (quote) {
      out += char;
      if (escaped) {
        // `\` + CRLF is one CSS line continuation; consume both code units so
        // the LF is not mistaken for an unescaped newline.
        if (char === '\r' && next === '\n') {
          out += next;
          index += 1;
        }
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === quote) {
        quote = '';
        continue;
      }
      if (char === '\n' || char === '\r' || char === '\f') {
        // CSS Syntax L3 terminates a string at an unescaped newline
        // (<bad-string-token>); continuing to read it as quoted data hides
        // declarations after the newline from the denylist fold.
        throw Error('Oros: unsafe style attribute in document content');
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      out += char;
      continue;
    }
    // An unquoted backslash escapes the next code point in CSS. In particular
    // `\/` is not the `/` of a comment opener; blindly treating it as one lets
    // an escaped slash swallow a real declaration from the denylist fold.
    if (char === '\\') {
      out += char;
      if (next === '\r' && css[index + 2] === '\n') {
        out += '\r\n';
        index += 2;
      } else if (next !== undefined) {
        out += next;
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index + 1 < css.length && !(css[index] === '*' && css[index + 1] === '/')) index += 1;
      if (index + 1 >= css.length) {
        throw Error('Oros: unsafe style attribute in document content');
      }
      index += 1;
      continue;
    }
    out += char;
  }
  return out;
}

const unsafeStyleFunctions = /(?:url|image-set|image|src|attr|cross-fade|element|paint)\s*\(/;
const unsafeStyleDirectives =
  /(?:expression\s*\(|@import|javascript:|vbscript:|data:|behavior\s*:|-moz-binding|progid\s*:)/;

function assertSafeStyle(value) {
  const folded = stripCssComments(String(value))
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_match, hex) => {
      const code = Number.parseInt(hex, 16);
      return code === 0 || code > 0x10ffff ? '\uFFFD' : String.fromCodePoint(code);
    })
    .replace(/\\(.)/g, '$1')
    .replace(/[\t\n\r\f]/g, '')
    .toLowerCase();
  if (unsafeStyleFunctions.test(folded) || unsafeStyleDirectives.test(folded)) {
    throw Error('Oros: unsafe style attribute in document content');
  }
}

/**
 * Convert Oros's sanitized HTML tree to static JSX for the Router compiler.
 * Fails closed on executable/metadata/foreign-content elements, unsafe
 * attribute names (event handlers, `srcdoc`, `innerHTML`-style sinks), unsafe
 * URL schemes and CSS-valued `style` declarations.
 */
export function articleJsx(html, rewriteHref = (href) => href) {
  const tree = fromHtml(html, { fragment: true });
  function render(node) {
    if (node.type === 'text') return '{' + JSON.stringify(node.value) + '}';
    if (node.type === 'comment' || node.type === 'doctype') return '';
    if (node.type === 'root') return node.children.map(render).join('');
    if (node.type !== 'element' || !/^[a-z][a-z0-9.-]*$/i.test(node.tagName)) {
      throw Error('Oros: unsupported document node ' + node.type);
    }
    if (unsafeElements.has(node.tagName.toLowerCase())) {
      throw Error('Oros: unsafe document element ' + node.tagName);
    }
    const attrs = Object.entries(node.properties)
      .flatMap(([key, value]) => {
        const name = attributeName(key);
        if (!isSafeAttributeName(name)) {
          throw Error('Oros: unsafe document attribute ' + name);
        }
        if (value == null || value === false) return [];
        const normalized =
          name === 'href' && typeof value === 'string'
            ? rewriteHref(value)
            : Array.isArray(value)
              ? value.join(' ')
              : value;
        if (!['string', 'number', 'boolean'].includes(typeof normalized)) {
          throw Error('Oros: unsupported attribute ' + name);
        }
        if (urlAttributes.has(name)) {
          const unsafe = urlCandidates(name, normalized).some((candidate) =>
            unsafeUrlSchemeAttribute('href', candidate),
          );
          if (unsafe) throw Error('Oros: unsafe URL in document attribute ' + name);
        }
        if (name === 'style') assertSafeStyle(normalized);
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
 *
 * `.mdx` is opt-in: `mdx` defaults to `false` and must be set to `true` (or
 * a renderer object) only when every author and imported module is trusted.
 * MDX and its renderers execute build-time code with Node.js privileges.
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
        // Fail closed: `.mdx` executes trusted modules at build time, so the
        // adapter follows the documented explicit-opt-in contract.
        mdx: options.mdx ?? false,
        reservedIds: options.reservedIds,
        language: options.language,
        transformText: options.transformText,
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
          'export const head = ' + JSON.stringify(head) + ';',
          'export default function DocumentPage() { return ' + content + '; }',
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
