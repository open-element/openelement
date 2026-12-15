// Oros owns Shiki and the emitted markup. The site owns its accepted
// fence names and uses the same renderer for Markdown and authored samples.
import { articleIdentity } from '../content-collections.ts';
import { createCodeHighlighter } from '@openelement/oros/highlight';
import { buildArticles } from '@openelement/oros/generator';
import { readingChromeStrings } from '../app/site-ui/chrome-strings.ts';
import { slugifyHeadingId } from '../app/site-ui/article-body.ts';
import { normalizeSiteHref } from '../app/site-ui/site-url.ts';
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
