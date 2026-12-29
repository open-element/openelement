import { Caption, Sample } from './renderer/shell.js';
import { trustedHtml } from '@openelement/element/html';
import { metadata, getConfig, defaultInput } from './content/core.js';
import { writeSite } from './renderer/layout.js';
import { pages } from './content/pages.js';
import { article } from './renderer/article.js';
import { indexSite as index } from './search.js';
import type { OrosIslandDefinition } from './islands.js';

export type { OrosIslandDefinition };

export interface ArticleOptions {
  /** Executes trusted modules at build time with Node.js privileges. Defaults to the zero-React native HTML/Web Components JSX runtime; pass `{ renderer: 'react' }` to opt into React MDX. */
  mdx?: boolean | { renderer?: 'native' | 'react'; components?: Record<string, unknown> };
  markdoc?: import('@markdoc/markdoc').Config;
  /** Admitted heterogeneous Web Component islands (e.g. Lit T2 DSD SSR, Web Awesome, Element) with optional per-page script/stylesheet delivery. */
  islands?: readonly OrosIslandDefinition[];
  reservedIds?: readonly string[];
  headingId?: (label: string, usedIds: Set<string>) => string;
  language?: (path: string) => string;
  sectionAnchor?: (language: string, heading: string) => string;
  /** Resolve a Markdown link on the AST before HTML serialization. Receives the article path and language so custom shells can map locale or IA routes; code samples are never seen here. */
  normalizeHref?: (href: string, context: { path: string; lang: string }) => string;
  /** Trusted build code. Escape all interpolated content before returning HTML. */
  highlight?: (code: string, language: string, escapedBlock: string) => string;
  transformText?: (text: string) => string;
}

export interface Article {
  path: string;
  metadata: Readonly<Record<string, unknown>>;
  title: string;
  lang: string;
  outline: { id: string; label: string; level: 2 | 3 }[];
  html: string;
  hasHeading: boolean;
  description?: string;
}

/** One classic script emitted at the end of the body. */
export type SiteScript =
  | string
  | {
      /** Root-relative .js URL from `assets`, including `base`. */
      src: string;
      /** Emit `<script defer src="...">` so parsing is not blocked. */
      defer?: boolean;
    };

export type SiteOptions = ArticleOptions & {
  input?: string[];
  output?: string;
  base?: string;
  /** Emit Pagefind search. `true` loads the Pagefind component UI eagerly; `'lazy'` emits the
   * index and search markup but leaves loading the UI stylesheet/module to the site until the
   * reader shows search intent (click, keyboard shortcut or focus). Defaults to disabled; set
   * `true` or `'lazy'` to emit search. */
  search?: boolean | 'lazy';
  /** Match translated sections by position when outlines have the same length and IDs differ. */
  alignedSections?: boolean;
  /** Partial UI translations by BCP 47 locale. Pagefind localizes its own dialog. */
  labels?: Record<
    string,
    Partial<
      Record<
        'pages' | 'toc' | 'skip' | 'neighbors' | 'search' | 'copy' | 'copied' | 'copyFailed',
        string
      >
    >
  >;
  title?: string;
  origin?: string;
  /** Site icon URL, including the base path. */
  icon?: string;
  /** Default social preview image for pages without a page-level `image` front matter.
   * A site-absolute path (`/og-default.png`) or an absolute http(s) URL. Emitted as
   * `og:image` and `twitter:image` (absolute when `origin` is set). */
  image?: string;
  /** Value for `<meta name="color-scheme">`. Defaults to `'light dark'` while a
   * theme is active (the default Basecoat theme supports both schemes); set
   * `'light'`/`'dark'` for a single-scheme custom theme, or omit with `theme: false`. */
  colorScheme?: 'light' | 'dark' | 'light dark';
  /** Optional top-level navigation links rendered in the site header (ideal for personal sites and blogs). */
  nav?: readonly { label: string; href: string }[];
  /** Emit an RSS 2.0 feed for dated non-draft posts (requires `origin`). Defaults to `rss.xml`. */
  feed?: boolean | { path?: string; title?: string; description?: string };
  /** Include `draft: true` pages in the generated site. Defaults to `false`. */
  drafts?: boolean;
  /** Use directory and extensionless URLs in canonical links, language alternates and sitemap. */
  cleanCanonicalUrls?: boolean;
  assets?: string;
  /** Additional public filenames mapped to local package assets, such as font files and licenses. */
  assetFiles?: Record<string, URL>;
  /** Site theme CSS entry compiled by Vite and Tailwind into `oros-theme.css`.
   * Omitted: the built-in Basecoat Nova default theme (`@openelement/oros/theme.css`)
   * is compiled and linked. Set a local CSS path to replace it (import
   * `@openelement/oros/theme.css` first to extend the default theme), or `false` to
   * emit semantic HTML with no theme stylesheet. */
  theme?: string | false;
  /** Additional stylesheet URL linked as-is. */
  stylesheet?: string;
  /** Trusted classic scripts from assets, e.g. ['/library/theme.js'] or
   * `[{ src: '/site-ui.js', defer: true }]`. Use root-relative .js URLs including the site base.
   * Scripts run in order at the end of the body before DOMContentLoaded; `defer` adds the
   * parser-deferred attribute while preserving classic-script execution order among deferred scripts. */
  scripts?: readonly SiteScript[];
  /** Trusted classic scripts from assets emitted synchronously in <head> after the stylesheets,
   * e.g. ['/preference.js']. Use root-relative .js URLs including the site base. Intended for
   * first-paint bootstrapping such as restoring a stored color preference before the body paints.
   * The files must be present in `assets`; no inline script is emitted, so CSP script-src 'self'
   * keeps working. With the default theme (unless `theme: false`), the generated
   * `oros-early.js` helper runs before these site head scripts to mark the root for the
   * first-paint mobile chapter collapse and to restore native navigation after 4s if the
   * client never enhances it. */
  headScripts?: readonly string[];
  /** Root-relative `.woff2` URLs (including the site base) from `assets` to preload in `<head>`
   * as `rel="preload" as="font" type="font/woff2" crossorigin="anonymous"`. Keeps webfonts from
   * reflowing the first painted page; files must exist in `assets` or `assetFiles`. */
  fontPreloads?: readonly string[];
  /** Trusted build code receiving each finished HTML document and its page metadata, returning
   * the document to write. Intended for decorating generated markup with component classes the
   * author cannot write in plain Markdown (for example Basecoat table/card/button classes).
   * Escape or validate anything you interpolate; never pass a callback from page content. */
  decorateHtml?: (
    html: string,
    page: { path: string; href: string; lang: string; title: string; description?: string },
  ) => string;
  /** Trusted build code returning the contents of the site header. */
  header?: (page: { lang: string; title: string; href: string }) => string;
};

export const indexSite: (
  root: string,
  base?: string,
) => Promise<Record<string, { hash: string; wasm: string | null; page_count: number }>> = index;

export async function buildArticles(
  input: string[],
  options: ArticleOptions = {},
): Promise<Article[]> {
  const entries = await metadata(input, options);
  // Keep `buildArticles` byte-for-byte consistent with the site pipeline:
  // unless the caller supplies its own highlighter, fenced code gets the same
  // captioned Shiki samples as `oros build`.
  const painter = options.highlight ? null : await createPainter();
  try {
    const highlight = options.highlight ?? painter?.highlight;
    return pages(entries, '.html', options).map((page) => article(page, { ...options, highlight }));
  } finally {
    painter?.dispose();
  }
}

async function site(entries: unknown[], options: SiteOptions) {
  const reservedIds = ['oros-content', ...(options.reservedIds ?? [])];
  const documents = pages(entries, '.html', { ...options, reservedIds });
  const painter = options.highlight ? null : await createPainter();
  try {
    const highlight = options.highlight ?? painter?.highlight;
    const articles = documents.map((page) => article(page, { ...options, highlight }));
    return await writeSite(articles, options);
  } finally {
    painter?.dispose();
  }
}

async function createPainter() {
  const { createCodeHighlighter } = await import('./highlight.js');
  const languages = new Map(
    Object.entries({
      sh: 'Terminal',
      js: 'JavaScript',
      json: 'JSON',
      md: 'Markdown',
      yaml: 'YAML',
      ts: 'TypeScript',
      tsx: 'TSX',
      jsx: 'JSX',
      html: 'HTML',
      text: 'Text',
      txt: 'Text',
      plaintext: 'Text',
      css: 'CSS',
      bash: 'Terminal',
      shell: 'Terminal',
    }),
  );
  const highlighter = await createCodeHighlighter([...languages.keys()]);
  return {
    dispose: highlighter.dispose,
    highlight(code: string, lang: string, fallback: string) {
      const label = languages.get(lang) ?? 'Code';
      const html = languages.has(lang) ? highlighter.render(code, lang) : fallback;
      return Sample({
        classes: label === 'Terminal' ? 'sample terminal' : 'sample',
        content: trustedHtml(Caption({ label }) + html),
      });
    },
  };
}

export async function buildSite({
  input = defaultInput,
  output = 'dist',
  ...options
}: SiteOptions = {}): Promise<
  (Pick<Article, 'title' | 'lang' | 'outline'> & { href: string; group: string })[]
> {
  return (await site(await metadata(input, options), { output, ...options })).index;
}

export default {
  name: 'oros-html',
  dependsOn: '@doc-kit/core/metadata',
  async generate(entries: unknown[]): Promise<string[]> {
    return (await site(entries, getConfig('oros-html'))).html;
  },
};
