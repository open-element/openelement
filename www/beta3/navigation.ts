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
    navLabel: { en: 'Docs', zh: '文档' },
    blurb: {
      en: 'Three things on day one: routes, components and forms.',
      zh: '第一天只学三件事：路由、组件、表单。',
    },
  },
  {
    key: 'core',
    href: '/core/components/',
    label: { en: 'Core', zh: '核心' },
    navLabel: { en: 'Core', zh: '核心' },
    blurb: {
      en: 'Components, routing and the rendering model that stays in the browser.',
      zh: '组件、路由，以及最终留在浏览器里的渲染模型。',
    },
  },
  {
    key: 'guides',
    href: '/guides/styling/',
    label: { en: 'Guides', zh: '指南' },
    navLabel: { en: 'Guides', zh: '指南' },
    blurb: {
      en: 'Styling, forms, security and the path from Beta 2.',
      zh: '样式、表单、安全，以及从 Beta 2 迁移的路径。',
    },
  },
  {
    key: 'reference',
    href: '/reference/element/',
    label: { en: 'Reference', zh: '参考' },
    navLabel: { en: 'Reference', zh: '参考' },
    blurb: {
      en: 'Generated API reference, error codes and the agent index.',
      zh: '自动生成的 API 参考、错误代码与 Agent 索引。',
    },
  },
] as const;

export const LOCALE_LABEL: Record<SiteLang, string> = { en: 'English', zh: '中文' };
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

/** The section key whose prefix owns a route path, or undefined for `/`. */
export function sectionOfPath(path: string): (typeof SECTIONS)[number]['key'] | undefined {
  const bare = path.startsWith('/zh/') ? path.slice(3) : path;
  return SECTIONS.find(
    (section) =>
      bare === section.href ||
      bare.startsWith(section.href.slice(0, section.href.lastIndexOf('/') + 1)),
  )?.key;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Header section links as trusted HTML. The generated server-component list
 * model only lowers `.map` over a prop array, so the chrome builds its small
 * repeated markup as a string and injects it at the one trusted boundary.
 */
export function headerNavHtml(lang: string, path?: string): string {
  const zh = isZhLang(lang);
  const active = path ? sectionOfPath(path) : undefined;
  return SECTIONS.map((section) => {
    const current = active === section.key ? ' aria-current="page"' : '';
    return (
      '<a class="oe-nav-link" href="' +
      escapeHtml(sectionHref(section.href, lang)) +
      '"' +
      current +
      '>' +
      escapeHtml(section.navLabel[zh ? 'zh' : 'en']) +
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
              '<a class="oe-doc-nav-link" href="' +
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
            '<details class="oe-nav-archive"><summary>' +
            escapeHtml(group.group) +
            '</summary>' +
            links +
            '</details>'
          );
        return (
          '<section class="oe-nav-group"><p class="oe-nav-group-label">' +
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
