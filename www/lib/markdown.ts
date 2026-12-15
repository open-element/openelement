/**
 * site markdown pipeline — Oros + build-time syntax highlighting.
 *
 * The ONE renderer for every authored Markdown surface (guide, architecture,
 * guide and architecture collections). Code fences are compiled to
 * token-span HTML by Shiki here, on the build machine: the highlighter, its
 * grammars and its theme are devDependencies that never enter a page bundle
 * or a published package. The emitted token classes resolve through the site
 * palette (www/site-css.css), so the light/dark palettes switch with
 * `data-theme` exactly like every other site color, with no runtime
 * highlighter and no highlight flash.
 *
 * Shiki runs on the JavaScript regex engine in strict mode: if a grammar is
 * not JS-engine-compatible the create call throws and the build fails — no
 * Oniguruma WASM is loaded at all.
 *
 * Language policy (fail closed): a fence whose language is neither in the
 * alias table nor a plain-text alias throws at generation time — an unknown
 * grammar must be added here deliberately, never silently rendered plain.
 *
 * Code authored outside Markdown (page-component code blocks) shares this
 * pipeline through {@linkcode highlightSiteCode} — same highlighter instance,
 * same theme variables, one grammar table.
 */

import { articleIdentity } from '../content-collections.ts';
import { highlightClasses } from '@openelement/oros/highlight';
import { buildArticles } from '@openelement/oros/generator';
import { readingChromeStrings } from '../app/site-ui/chrome-strings.ts';
import { slugifyHeadingId } from '../app/site-ui/article-body.ts';
import { normalizeSiteHref } from '../app/site-ui/site-url.ts';
import {
  createCssVariablesTheme,
  createHighlighter,
  createJavaScriptRegexEngine,
  type Highlighter,
} from 'shiki';

/**
 * Keep Shiki's semantic color assignments and use the document stylesheet's
 * live palette for the site's light DOM code, including projected samples.
 */
export const siteCodeTheme = createCssVariablesTheme({ variablePrefix: '--shiki-' });

/** Grammars loaded into the highlighter — the full closed set the site needs. */
const SITE_CODE_LANGS = ['typescript', 'tsx', 'javascript', 'json', 'bash', 'css', 'html', 'text'];

/**
 * Fence-info aliases the authored content uses, mapped onto the grammars
 * above. Anything outside this table (or PLAIN_FENCE_LANGS) fails the build.
 */
const FENCE_LANG_ALIASES: Readonly<Record<string, string>> = {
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
};

/** Fence languages that are deliberately unhighlighted. */
const PLAIN_FENCE_LANGS = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'none']);

let highlighterPromise: Promise<Highlighter> | undefined;

function loadSiteHighlighter(): Promise<Highlighter> {
  return (highlighterPromise ??= createHighlighter({
    themes: [siteCodeTheme],
    langs: SITE_CODE_LANGS,
    engine: createJavaScriptRegexEngine(),
  }));
}

function normalizeFenceLang(lang: string | undefined): string {
  return (lang ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
}

function highlightFenceSource(source: string, fence: string, highlighter: Highlighter): string {
  const grammar = FENCE_LANG_ALIASES[fence];
  if (!grammar) {
    throw new Error(
      `[markdown] unsupported fenced language '${fence}'. Add it to ` +
        `www/lib/markdown.ts (FENCE_LANG_ALIASES / SITE_CODE_LANGS) or use one of: ` +
        `${[...PLAIN_FENCE_LANGS].filter((lang) => lang !== '').join(', ')}.`,
    );
  }
  return highlighter.codeToHtml(source, {
    lang: grammar,
    theme: siteCodeTheme,
    // Repository snippets must produce identical bytes on slow builders.
    // Shiki otherwise silently stops coloring a line after 500 ms.
    tokenizeTimeLimit: 0,
    transformers: [highlightClasses],
  });
}

/**
 * The build-time highlighter, exported for code that lives outside the
 * markdown pipeline (the home/contributing page code blocks): same Shiki
 * instance, same `--shiki-*` theme variables, same fail-closed language
 * policy as the fences — never a second highlighter (P6). Pass a language
 * from FENCE_LANG_ALIASES or a plain-text alias for the unhighlighted
 * shape; anything else throws, exactly like an unknown fence.
 */
export async function highlightSiteCode(source: string, lang: string): Promise<string> {
  const fence = normalizeFenceLang(lang);
  if (PLAIN_FENCE_LANGS.has(fence)) {
    throw new Error(
      `[markdown] highlightSiteCode() has no plain path — pass a language from ` +
        `www/lib/markdown.ts FENCE_LANG_ALIASES (${Object.keys(FENCE_LANG_ALIASES).join(', ')}).`,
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
