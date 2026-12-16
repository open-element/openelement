export interface ArticleOptions {
  /** Executes trusted modules at build time with Node.js privileges. */
  mdx?: boolean | { components: Record<string, unknown> };
  markdoc?: import('@markdoc/markdoc').Config;
  reservedIds?: readonly string[];
  headingId?: (label: string, usedIds: Set<string>) => string;
  language?: (path: string) => string;
  sectionAnchor?: (language: string, heading: string) => string;
  normalizeHref?: (href: string) => string;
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
export function buildArticles(input: string[], options?: ArticleOptions): Promise<Article[]>;
export function buildSite(
  options?: ArticleOptions & {
    input?: string[];
    output?: string;
    base?: string;
    search?: boolean;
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
    /** Use directory and extensionless URLs in canonical links, language alternates and sitemap. */
    cleanCanonicalUrls?: boolean;
    assets?: string;
    /** Local CSS entry compiled with the default theme by Vite and Tailwind. */
    theme?: string;
    /** Additional stylesheet URL linked as-is. */
    stylesheet?: string;
    /** Trusted classic scripts from assets, e.g. ['/preference.js']. Use root-relative .js URLs
     * including the site base. Scripts run in order at the end of the body before DOMContentLoaded. */
    scripts?: readonly string[];
    /** Trusted build code returning the contents of the site header. */
    header?: (page: { lang: string; title: string; href: string }) => string;
  },
): Promise<(Pick<Article, 'title' | 'lang' | 'outline'> & { href: string; group: string })[]>;
declare const generator: {
  name: string;
  dependsOn: string;
  generate(entries: unknown[]): Promise<string[]>;
};
export default generator;
export function indexSite(
  root: string,
  base?: string,
): Promise<Record<string, { hash: string; wasm: string | null; page_count: number }>>;
