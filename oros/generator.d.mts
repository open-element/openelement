export interface ArticleOptions {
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
