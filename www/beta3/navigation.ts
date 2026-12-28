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
}

export interface PagerLink {
  readonly href: string;
  readonly label: string;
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

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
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

/**
 * Header section links as trusted HTML. The old site's header carried only
 * Docs and Blog; their active state spans the whole documentation or blog
 * subtree. The generated server-component list model lowers `.map` over a
 * prop array, so the chrome builds its small markup as a string.
 */
export function headerNavHtml(lang: string, path?: string): string {
  const zh = isZhLang(lang);
  const current = path ?? '';
  return HEADER_NAV.map((item) => {
    const active = item.key === 'docs' ? isDocsPath(current) : isBlogPath(current);
    return (
      '<a class="oe-nav-link inline-flex min-h-11 items-center rounded-md px-3 py-2 font-mono text-[13px] leading-none tracking-[0.01em] text-foreground no-underline transition-colors hover:bg-foreground/5' +
      (active ? ' font-bold underline decoration-1 underline-offset-[6px]' : ' font-medium') +
      '" href="' +
      escapeHtml(sectionHref(item.href, lang)) +
      '"' +
      (active ? ' aria-current="page"' : '') +
      '>' +
      escapeHtml(item.label[zh ? 'zh' : 'en']) +
      '</a>'
    );
  }).join('');
}

/** Sidebar/mobile documentation navigation as trusted HTML. */
export function sidebarNavHtml(
  groups: readonly { group: string; items: readonly NavItem[] }[],
  path: string,
  lang = 'en',
): string {
  const zh = isZhLang(lang);
  return (
    '<nav class="oe-doc-nav" aria-label="' +
    (zh ? '文档导航' : 'Documentation') +
    '">' +
    groups
      .map((group) => {
        const links = group.items
          .map((item) => {
            const current = item.href === path ? ' aria-current="page"' : '';
            return (
              '<a class="oe-doc-nav-link -ml-3 block border-l-2 border-transparent py-1.5 pr-2 pl-3 text-[13.5px] leading-[1.45] text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground" href="' +
              escapeHtml(item.href) +
              '"' +
              current +
              '>' +
              escapeHtml(item.label) +
              '</a>'
            );
          })
          .join('');
        if (group.group.startsWith('Beta 2'))
          return (
            '<details class="oe-nav-archive group mb-6"><summary class="mb-1.5 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 pl-3 font-mono text-[11px] font-bold tracking-[0.16em] text-muted-foreground uppercase [&::-webkit-details-marker]:hidden"><span>' +
            escapeHtml(group.group) +
            '</span><span aria-hidden="true" class="pr-1 text-xs transition-transform group-open:rotate-90">›</span></summary>' +
            links +
            '</details>'
          );
        return (
          '<section class="oe-nav-group mb-6"><p class="oe-nav-group-label mb-1.5 pl-3 font-mono text-[11px] font-bold tracking-[0.16em] text-muted-foreground uppercase">' +
          escapeHtml(group.group) +
          '</p>' +
          links +
          '</section>'
        );
      })
      .join('') +
    '</nav>'
  );
}
