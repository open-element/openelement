// Oros owns Shiki and the emitted markup. The site owns its accepted
// fence names and uses the same renderer for Markdown and authored samples.
import {
  ARTICLE_COLLECTION_ROUTES,
  type ArticleCollectionName,
} from './article-collection-routes.ts';
import { SITE_DEFAULT_LOCALE, isSiteLocale } from '../app/site-ui/i18n.ts';
import { createCodeHighlighter } from '@openelement/oros/highlight';
import { type Article, buildArticles } from '@openelement/oros/generator';
import { readingChromeStrings } from '../app/site-ui/chrome-strings.ts';
import { slugifyHeadingId } from '../app/site-ui/article-body.ts';
import { normalizeSiteHref } from '../app/site-ui/site-url.ts';
import { webAwesomeOrosIslands } from '../app/site-ui/web-awesome-ssr.ts';
/**
 * Fence-info aliases the authored content uses, mapped onto the grammars
 * for this site. Anything outside this table (or PLAIN_FENCE_LANGS) fails the build.
 */
const FENCE_LANG_ALIASES = new Map(
  Object.entries({
    ts: 'typescript',
    typescript: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    javascript: 'javascript',
    json: 'json',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    bash: 'bash',
    html: 'html',
    css: 'css',
  }),
);

/** Fence languages that are deliberately unhighlighted. */
const PLAIN_FENCE_LANGS = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'none']);

type Highlighter = Awaited<ReturnType<typeof createCodeHighlighter>>;
let highlighterPromise: Promise<Highlighter> | undefined;

function loadSiteHighlighter(): Promise<Highlighter> {
  // Trusted snippets must produce identical bytes on slow builders.
  const langs = [...new Set(FENCE_LANG_ALIASES.values())];
  return (highlighterPromise ??= createCodeHighlighter(langs, 0));
}

function normalizeFenceLang(lang: string | undefined): string {
  return (lang ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
}

function highlightFenceSource(source: string, fence: string, highlighter: Highlighter): string {
  const grammar = FENCE_LANG_ALIASES.get(fence);
  if (!grammar) {
    throw new Error(
      `[markdown] unsupported fenced language '${fence}'. Add it to ` +
        `www/lib/markdown.ts (FENCE_LANG_ALIASES) or use one of: ` +
        `${[...PLAIN_FENCE_LANGS].filter((lang) => lang !== '').join(', ')}.`,
    );
  }
  return highlighter.render(source, grammar);
}

export async function highlightSiteCode(source: string, lang: string): Promise<string> {
  const fence = normalizeFenceLang(lang);
  if (PLAIN_FENCE_LANGS.has(fence)) {
    throw new Error(
      `[markdown] highlightSiteCode() has no plain path — pass a language from ` +
        `www/lib/markdown.ts FENCE_LANG_ALIASES (${[...FENCE_LANG_ALIASES.keys()].join(', ')}).`,
    );
  }
  const highlighter = await loadSiteHighlighter();
  return highlightFenceSource(source, fence, highlighter);
}

export async function renderSiteArticles(
  input: string[],
  transformText: (value: string) => string,
) {
  const highlighter = await loadSiteHighlighter();
  const articles = await buildArticles(input, {
    reservedIds: ['start', 'page-outline'],
    headingId: slugifyHeadingId,
    language: (path) => articleIdentity(path).locale,
    sectionAnchor: (lang) => readingChromeStrings(lang).sectionAnchor,
    normalizeHref: normalizeSiteHref,
    transformText,
    islands: webAwesomeOrosIslands,
    highlight(source, lang, fallback) {
      const fence = normalizeFenceLang(lang);
      const html = PLAIN_FENCE_LANGS.has(fence)
        ? fallback
        : highlightFenceSource(source, fence, highlighter);
      return `<open-code-block>${html}</open-code-block>`;
    },
  });
  return new Map(articles.map((article) => [article.path, article]));
}

/** Unsuffixed documents belong to the configured default locale. */
export function articleIdentity(path: string) {
  const localized = path.match(/^(.+)\.([^/.]+)$/);
  if (!localized) return { slug: path, locale: SITE_DEFAULT_LOCALE };
  const locale = localized[2]!;
  if (!isSiteLocale(locale)) throw Error('Unknown article locale: ' + locale);
  return { slug: localized[1]!, locale };
}

export function projectArticle(
  name: ArticleCollectionName | 'blog',
  article: Article,
  stem: string,
) {
  const { slug, locale } = articleIdentity(stem);
  const {
    title,
    order,
    section = name === 'blog' ? 'Blog' : ARTICLE_COLLECTION_ROUTES[name].section,
    lede,
    navLabel,
  } = article.metadata;
  if (
    typeof title !== 'string' ||
    typeof order !== 'number' ||
    !Number.isFinite(order) ||
    typeof section !== 'string' ||
    (lede !== undefined && typeof lede !== 'string') ||
    (navLabel !== undefined && typeof navLabel !== 'string') ||
    (article.metadata.locale !== undefined && article.metadata.locale !== locale) ||
    article.lang !== locale
  )
    throw Error(article.path + ': invalid article frontmatter');
  return {
    slug,
    locale,
    frontmatter: {
      title,
      order,
      locale,
      section,
      ...(lede === undefined ? {} : { lede }),
      ...(navLabel === undefined ? {} : { navLabel }),
    },
    html: article.html,
    outline: article.outline,
  };
}

export type CollectionEntry = ReturnType<typeof projectArticle>;
