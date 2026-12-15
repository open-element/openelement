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
}
export function buildArticles(input: string[], options?: ArticleOptions): Promise<Article[]>;
export function buildSite(
  options?: ArticleOptions & {
    input?: string[];
    output?: string;
    base?: string;
    search?: boolean;
    /** Partial UI translations by BCP 47 locale. Result labels accept {{count}}. */
    labels?: Record<
      string,
      Partial<
        Record<
          | 'pages'
          | 'toc'
          | 'skip'
          | 'neighbors'
          | 'search'
          | 'close'
          | 'navigate'
          | 'open'
          | 'copy'
          | 'copied'
          | 'copyFailed'
          | 'browse'
          | 'searching'
          | 'empty'
          | 'unavailable'
          | `results_${'one' | 'two' | 'few' | 'many' | 'other'}`,
          string
        >
      >
    >;
    title?: string;
    origin?: string;
    assets?: string;
    stylesheet?: string;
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
