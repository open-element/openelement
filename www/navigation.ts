/**
 * Shared, dependency-free site navigation facts.
 *
 * Kept free of Node built-ins so route modules and components can import it in
 * the SSR bundle. `site.ts` reads the content collections and owns the
 * generated sidebar rows; the header/footer derive their section links here.
 *
 * Public URLs always end in `/` (the canonical form Cloudflare Pages serves
 * without a redirect). Route paths used by the build stay slash-free; use
 * `publicUrlPath` when turning a route path into an href.
 */
export type SiteLang = 'en' | 'zh';

export interface NavItem {
  readonly group: string;
  readonly label: string;
  readonly href: string;
  /** Present on a sidebar row when the page is the active route. */
  readonly current?: 'page';
}

export interface PagerLink {
  readonly href: string;
  readonly label: string;
}

export interface HeaderNavItem {
  readonly key: string;
  readonly href: string;
  readonly label: string;
  readonly className: string;
  readonly current?: 'page';
}

export interface OutlineItem {
  readonly id: string;
  readonly label: string;
  readonly level?: number;
}

export interface RailItem {
  readonly href: string;
  readonly label: string;
  readonly className: string;
}

export const SECTIONS = [
  {
    key: 'start',
    href: '/start/getting-started/',
    label: { en: 'Start', zh: '开始' },
  },
  {
    key: 'core',
    href: '/core/components/',
    label: { en: 'Core', zh: '核心' },
  },
  {
    key: 'guides',
    href: '/guides/styling/',
    label: { en: 'Guides', zh: '指南' },
  },
  {
    key: 'reference',
    href: '/reference/element/',
    label: { en: 'Reference', zh: '参考' },
  },
] as const;

/** The old site's top-level navigation: Docs and Blog only. */
export const HEADER_NAV = [
  { key: 'docs', href: '/docs/', label: { en: 'Docs', zh: '文档' } },
  { key: 'blog', href: '/blog/', label: { en: 'Blog', zh: '博客' } },
] as const;

export const LOCALE_HREFLANG: Record<SiteLang, string> = { en: 'en', zh: 'zh-CN' };

export const REPO_EDIT_BASE = 'https://github.com/open-element/openelement/edit/main/';

/** "Edit this page on GitHub" link for a repository-relative source path. */
export function editPageHref(sourcePath: string): string {
  return REPO_EDIT_BASE + sourcePath.replace(/^\/+/, '');
}

export function isZhLang(lang: string): boolean {
  return lang.toLowerCase().startsWith('zh');
}

/** Public URL path with the canonical trailing slash. */
export function publicUrlPath(path: string): string {
  if (!path || path === '/') return '/';
  return path.endsWith('/') ? path : path + '/';
}

export function homeHref(lang: string): string {
  return isZhLang(lang) ? '/zh/' : '/';
}

/** Mirror a public site path into the other locale (the site mirrors every route). */
export function alternateSitePath(path: string): string {
  const normalized = publicUrlPath(path);
  if (normalized === '/zh/') return '/';
  if (normalized.startsWith('/zh/')) return normalized.slice(3);
  return normalized === '/' ? '/zh/' : '/zh' + normalized;
}

export function otherLang(lang: string): SiteLang {
  return isZhLang(lang) ? 'en' : 'zh';
}

export function sectionHref(href: string, lang: string): string {
  return isZhLang(lang) ? '/zh' + publicUrlPath(href) : publicUrlPath(href);
}

/** True for every documentation-family route (Docs stays active across them). */
export function isDocsPath(path: string): boolean {
  const bare = publicUrlPath(path.startsWith('/zh/') ? path.slice(3) : path);
  return (
    bare === '/docs/' ||
    ['/start/', '/core/', '/guides/', '/reference/', '/errors/'].some((prefix) =>
      bare.startsWith(prefix),
    )
  );
}

/** True for the blog index and its articles. */
export function isBlogPath(path: string): boolean {
  const bare = publicUrlPath(path.startsWith('/zh/') ? path.slice(3) : path);
  return bare === '/blog/' || bare.startsWith('/blog/');
}

const HEADER_LINK_BASE =
  'oe-nav-link inline-flex min-h-11 items-center rounded-md px-3 py-2 font-mono text-[13px] leading-none tracking-[0.01em] text-foreground no-underline transition-colors hover:bg-foreground/5';
const HEADER_LINK_ACTIVE = 'font-bold underline decoration-1 underline-offset-[6px]';
const HEADER_LINK_IDLE = 'font-medium';

/** Header section links as data for the server-rendered chrome component. */
export function headerNavItems(lang: string, path?: string): HeaderNavItem[] {
  const zh = isZhLang(lang);
  const current = path ?? '';
  return HEADER_NAV.map((item) => {
    const active = item.key === 'docs' ? isDocsPath(current) : isBlogPath(current);
    return {
      key: item.key,
      href: sectionHref(item.href, lang),
      label: item.label[zh ? 'zh' : 'en'],
      className: `${HEADER_LINK_BASE} ${active ? HEADER_LINK_ACTIVE : HEADER_LINK_IDLE}`,
      ...(active ? { current: 'page' as const } : {}),
    };
  });
}

const RAIL_LINK_BASE =
  'block border-s-2 border-transparent py-1.5 ps-3 text-[13px] leading-[1.45] break-words text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=location]:border-foreground aria-[current=location]:font-semibold aria-[current=location]:text-foreground';

/** Rail links as data for the server-rendered documentation shell. */
export function railItems(outline: readonly OutlineItem[], lang: string): RailItem[] {
  const zh = isZhLang(lang);
  return [
    { href: '#start', label: zh ? '概览' : 'Overview', className: RAIL_LINK_BASE },
    ...outline.map((item) => ({
      href: '#' + item.id,
      label: item.label,
      className: RAIL_LINK_BASE + (item.level === 3 ? ' ps-6 text-xs' : ''),
    })),
  ];
}
