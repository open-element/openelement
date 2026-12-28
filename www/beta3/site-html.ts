/**
 * The site's shared HTML chrome (header, footer, docs shell) as string builders.
 *
 * One owner for the header/footer/navigation markup used by the generated
 * documentation pages, the reference pages, the static hub pages, the two home
 * routes and the 404 document. Building the shell here keeps the
 * Oros-generated article HTML at exactly one trusted-HTML sink; every authored
 * string is escaped before it enters.
 *
 * Styling is Tailwind v4 + Basecoat (Nova). The old site's visual world is
 * carried by (a) the semantic tokens in `oe-tokens.css`, (b) Tailwind utilities
 * for layout, spacing and type, and (c) Basecoat components (`btn`, `badge`,
 * `card`, `kbd`, `input`, `tabs`, `alert`) — this file only adds semantic hook
 * classes, not a second component stylesheet.
 */
import {
  alternateSitePath,
  headerNavHtml,
  homeHref,
  isZhLang,
  LOCALE_HREFLANG,
  otherLang,
  sectionHref,
  sidebarNavHtml,
  type NavItem,
  type PagerLink,
} from './navigation.ts';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll("'", '&#39;');
}

const MARK =
  '<svg viewBox="0 0 32 32" width="26" height="26" fill="none" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M16 2A14 14 0 1 0 30 16Z M14 11A7 7 0 0 1 14 25A7 7 0 0 1 14 11Z"/></svg>';
const THEME_ICONS =
  '<svg class="oe-moon size-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z"/></svg>' +
  '<svg class="oe-sun hidden size-4 dark:block" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1"/></svg>';
const SYSTEM_ICON =
  '<svg class="size-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.6" y="2.4" width="12.8" height="8.8" rx="1.1"/><path d="M5.4 14h5.2M8 11.2V14"/></svg>';
const SEARCH_ICON =
  '<svg class="size-[15px]" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>';
const GITHUB_ICON =
  '<svg class="size-5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';
const MENU_ICON =
  '<svg class="oe-menu-open size-[18px]" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg>' +
  '<svg class="oe-menu-close size-[18px]" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg>';

const REPO = 'https://github.com/open-element/openelement';
const WRAP = 'mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]';

/** The no-JS search fallback: a plain link to the reference index. */
function searchFallbackHtml(lang: string): string {
  const zh = isZhLang(lang);
  return (
    '<a class="oe-search-trigger btn h-9 gap-1.5 rounded-lg px-2 font-mono text-xs" data-variant="ghost" data-size="sm" href="' +
    escapeAttr(sectionHref('/reference/', lang)) +
    '" data-search-fallback aria-label="' +
    (zh
      ? '搜索文档 ⌘K — 无 JavaScript 时浏览参考'
      : 'Search docs ⌘K — browse the reference without JavaScript') +
    '">' +
    SEARCH_ICON +
    '<kbd class="oe-search-kbd kbd hidden h-6 min-w-7 rounded-md border border-border bg-transparent px-1.5 font-mono text-[11px] font-normal text-muted-foreground sm:inline-flex" aria-hidden="true">⌘K</kbd></a>'
  );
}

export function chromeHeaderHtml(lang: string, path?: string, alternate?: string): string {
  const zh = isZhLang(lang);
  const other = otherLang(lang);
  const alt = alternate ?? alternateSitePath(path ?? homeHref(lang));
  const active = headerNavHtml(lang, path);
  const themeLabel = zh ? '主题' : 'Theme';
  const toggleLabel = zh ? '切换浅色/深色主题' : 'Toggle light and dark theme';
  const systemLabel = zh ? '跟随系统主题' : 'Follow system theme';
  return (
    '<header class="oe-header sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur-md" data-pagefind-ignore>' +
    '<div class="oe-header-inner mx-auto grid min-h-[var(--oe-header-h)] w-full max-w-[78rem] grid-cols-[1fr_auto] items-center gap-0.5 px-1.5 min-[480px]:gap-2 min-[480px]:px-2 min-[900px]:grid-cols-[1fr_auto_1fr]">' +
    '<a class="oe-brand inline-flex min-h-11 min-w-0 items-center gap-1.5 justify-self-start text-base font-bold tracking-[-0.02em] text-foreground no-underline max-[480px]:gap-1.5 max-[399px]:gap-1" href="' +
    escapeAttr(homeHref(lang)) +
    '" aria-label="' +
    (zh ? 'openElement 首页' : 'openElement home') +
    '"><span class="inline-flex shrink-0 text-foreground" aria-hidden="true">' +
    MARK +
    '</span><span class="leading-none max-[389px]:hidden">openElement</span></a>' +
    '<nav class="oe-header-nav hidden items-center justify-center gap-1 min-[900px]:flex" aria-label="' +
    (zh ? '主导航' : 'Primary') +
    '">' +
    active +
    '</nav>' +
    '<div class="oe-header-actions flex items-center gap-0.5 justify-self-end min-[900px]:gap-1">' +
    '<a class="oe-lang btn h-9 rounded-lg px-2.5 font-mono text-xs font-normal max-[399px]:px-2" data-variant="ghost" data-size="sm" href="' +
    escapeAttr(alt) +
    '" hreflang="' +
    LOCALE_HREFLANG[other] +
    '" lang="' +
    other +
    '">' +
    (zh
      ? '<span class="oe-locale-full">English</span><span class="oe-locale-short">EN</span>'
      : '中文') +
    '</a>' +
    '<doc-search class="inline-flex items-center">' +
    searchFallbackHtml(lang) +
    '</doc-search>' +
    '<div class="oe-theme-controls inline-flex items-center gap-0.5 min-[900px]:gap-1" role="group" aria-label="' +
    themeLabel +
    '">' +
    '<button type="button" class="oe-icon-button btn size-9 rounded-full p-0" data-variant="ghost" data-size="icon" data-theme-toggle aria-label="' +
    toggleLabel +
    '" title="' +
    toggleLabel +
    '">' +
    THEME_ICONS +
    '</button>' +
    '<button type="button" class="oe-system-button btn size-9 rounded-full p-0" data-variant="ghost" data-size="icon" data-theme-system aria-label="' +
    systemLabel +
    '" aria-pressed="false" title="' +
    systemLabel +
    '">' +
    SYSTEM_ICON +
    '</button>' +
    '</div>' +
    '<a class="oe-header-repo btn inline-flex size-9 rounded-full p-0 max-[359px]:hidden" data-variant="ghost" data-size="icon" href="' +
    REPO +
    '" target="_blank" rel="noopener noreferrer" aria-label="' +
    (zh ? 'GitHub 仓库' : 'GitHub repository') +
    '">' +
    GITHUB_ICON +
    '</a>' +
    '<details class="oe-site-menu relative min-[900px]:hidden">' +
    '<summary class="oe-menu-trigger btn size-9 list-none rounded-lg p-0 [&::-webkit-details-marker]:hidden" data-variant="outline" data-size="icon" aria-label="' +
    (zh ? '打开导航菜单' : 'Open navigation menu') +
    '">' +
    MENU_ICON +
    '</summary>' +
    '<div class="oe-menu-panel absolute top-[calc(100%+0.5rem)] right-0 z-50 min-w-52 rounded-xl border border-border bg-card p-2 shadow-lg"><nav class="grid gap-0.5" aria-label="' +
    (zh ? '移动端导航' : 'Mobile navigation') +
    '">' +
    active +
    '</nav></div>' +
    '</details>' +
    '</div></div></header>'
  );
}

export function chromeFooterHtml(lang: string): string {
  const zh = isZhLang(lang);
  const link =
    'block py-1 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground';
  return (
    '<footer class="oe-footer border-t border-border bg-background text-sm text-muted-foreground" data-pagefind-ignore>' +
    '<div class="' +
    WRAP +
    ' grid grid-cols-2 gap-6 px-0 py-8 sm:px-8 md:gap-12 md:py-10">' +
    '<nav aria-label="' +
    (zh ? '文档链接' : 'Documentation links') +
    '"><p class="oe-footer-label mb-4 text-sm font-semibold text-foreground">' +
    (zh ? '文档' : 'Docs') +
    '</p>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/docs/', lang)) +
    '">' +
    (zh ? '文档首页' : 'Documentation') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/start/getting-started/', lang)) +
    '">' +
    (zh ? '快速开始' : 'Getting Started') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/reference/', lang)) +
    '">' +
    (zh ? 'API 参考' : 'API Reference') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/errors/', lang)) +
    '">' +
    (zh ? '错误代码' : 'Error Codes') +
    '</a>' +
    '</nav>' +
    '<nav aria-label="' +
    (zh ? '项目链接' : 'Project links') +
    '"><p class="oe-footer-label mb-4 text-sm font-semibold text-foreground">' +
    (zh ? '项目' : 'Project') +
    '</p>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/blog/', lang)) +
    '">' +
    (zh ? '博客' : 'Blog') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/changelog/', lang)) +
    '">' +
    (zh ? '更新日志' : 'Changelog') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/contributing/', lang)) +
    '">' +
    (zh ? '贡献指南' : 'Contributing') +
    '</a>' +
    '<a class="' +
    link +
    '" href="' +
    escapeAttr(sectionHref('/roadmap/', lang)) +
    '">' +
    (zh ? '路线图' : 'Roadmap') +
    '</a>' +
    '</nav>' +
    '</div>' +
    '<div class="' +
    WRAP +
    ' flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-[13px]">' +
    '<span>© 2026 openElement</span>' +
    '<a class="text-inherit underline underline-offset-4 hover:text-foreground" href="' +
    REPO +
    '/blob/main/LICENSE">MIT License</a>' +
    '</div></footer>'
  );
}

export interface OutlineItem {
  readonly id: string;
  readonly label: string;
  readonly level?: number;
}

export interface DocShellInput {
  lang: string;
  /** Public path with trailing slash (used for the active sidebar row). */
  path: string;
  alternate: string;
  title: string;
  lede?: string;
  metaLine?: string;
  sectionLabel: string;
  sectionHref: string;
  navGroups: readonly { group: string; items: readonly NavItem[] }[];
  /** Sanitized Oros article HTML or generated page markup. */
  html: string;
  outline?: readonly OutlineItem[];
  notice?: string;
  prev?: PagerLink;
  next?: PagerLink;
}

const RAIL_LINK =
  'block border-l-2 border-transparent py-1.5 pl-3 text-[13px] leading-[1.45] break-words text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=location]:border-foreground aria-[current=location]:font-semibold aria-[current=location]:text-foreground';

function railLinksHtml(outline: readonly OutlineItem[], lang: string): string {
  const zh = isZhLang(lang);
  const items: OutlineItem[] = [
    { id: 'start', label: zh ? '概览' : 'Overview', level: 2 },
    ...outline,
  ];
  return items
    .map(
      (item) =>
        '<a class="' +
        RAIL_LINK +
        (item.level === 3 ? ' pl-6 text-xs' : '') +
        '" href="#' +
        escapeAttr(item.id) +
        '" data-rail-link>' +
        escapeHtml(item.label) +
        '</a>',
    )
    .join('');
}

function railHtml(outline: readonly OutlineItem[], lang: string): string {
  const zh = isZhLang(lang);
  const label = zh ? '本页目录' : 'On this page';
  if (outline.length === 0) return '';
  return (
    '<aside class="oe-doc-rail sticky top-[var(--oe-header-h)] hidden max-h-[calc(100dvh-var(--oe-header-h))] self-start overflow-y-auto py-14 lg:block" aria-label="' +
    label +
    '" data-pagefind-ignore>' +
    '<p class="oe-rail-label mb-3 font-mono text-[11px] font-bold tracking-[0.14em] text-muted-foreground uppercase">' +
    label +
    '</p>' +
    '<nav class="grid gap-0.5" aria-label="' +
    label +
    '">' +
    railLinksHtml(outline, lang) +
    '</nav></aside>'
  );
}

function mobileRailHtml(outline: readonly OutlineItem[], lang: string): string {
  const zh = isZhLang(lang);
  const label = zh ? '本页目录' : 'On this page';
  if (outline.length === 0) return '';
  return (
    '<details class="oe-rail-mobile mb-7 rounded-xl border border-border bg-card lg:hidden" data-pagefind-ignore>' +
    '<summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">' +
    '<span>' +
    label +
    '</span><span class="ml-auto text-[13px] font-normal text-muted-foreground" data-rail-current>' +
    (zh ? '概览' : 'Overview') +
    '</span></summary>' +
    '<nav class="grid gap-0.5 px-3 pb-3" aria-label="' +
    label +
    '">' +
    railLinksHtml(outline, lang) +
    '</nav></details>'
  );
}

/** Full documentation shell markup — the one trusted HTML body per doc page. */
export function renderDocShell(input: DocShellInput): string {
  const zh = isZhLang(input.lang);
  const nav = sidebarNavHtml(input.navGroups, input.path, input.lang);
  const outline = input.outline ?? [];
  const notice = input.notice
    ? '<aside class="archive-notice alert mb-5 border-dashed bg-transparent text-[13px] text-muted-foreground" aria-label="' +
      (zh ? '归档文档说明' : 'Archive notice') +
      '">' +
      escapeHtml(input.notice) +
      '</aside>'
    : '';
  const lede = input.lede
    ? '<p class="oe-doc-lede mt-4 max-w-[40rem] text-lg leading-relaxed text-muted-foreground">' +
      escapeHtml(input.lede) +
      '</p>'
    : '';
  const metaLine = input.metaLine
    ? '<p class="oe-doc-meta mt-3 font-mono text-xs text-muted-foreground">' +
      escapeHtml(input.metaLine) +
      '</p>'
    : '';
  const pagerLink =
    'block rounded-xl border border-border px-5 py-4 text-foreground no-underline transition-colors hover:border-foreground';
  const pager =
    input.prev || input.next
      ? '<nav class="oe-doc-pager mt-12 grid grid-cols-1 gap-4 border-t border-border pt-6 sm:grid-cols-2" aria-label="' +
        (zh ? '上一页与下一页' : 'Previous and next') +
        '" data-pagefind-ignore>' +
        (input.prev
          ? '<a class="oe-pager-prev ' +
            pagerLink +
            '" href="' +
            escapeAttr(input.prev.href) +
            '"><span class="mb-1 block font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">← ' +
            (zh ? '上一篇' : 'Previous') +
            '</span><strong class="block text-[15px] font-semibold">' +
            escapeHtml(input.prev.label) +
            '</strong></a>'
          : '<span></span>') +
        (input.next
          ? '<a class="oe-pager-next ' +
            pagerLink +
            ' sm:col-start-2 sm:text-end" href="' +
            escapeAttr(input.next.href) +
            '"><span class="mb-1 block font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">' +
            (zh ? '下一篇' : 'Next') +
            ' →</span><strong class="block text-[15px] font-semibold">' +
            escapeHtml(input.next.label) +
            '</strong></a>'
          : '') +
        '</nav>'
      : '';
  return (
    '<div class="oe-shell flex min-h-dvh flex-col bg-background text-foreground">' +
    '<a class="skip-link" href="#main-content">' +
    (zh ? '跳到正文' : 'Skip to content') +
    '</a>' +
    chromeHeaderHtml(input.lang, input.path, input.alternate) +
    '<div class="oe-doc-shell mx-auto grid w-[min(78rem,calc(100%-2*var(--site-gutter)))] grid-cols-1 items-start lg:grid-cols-[clamp(12.5rem,18vw,16.5rem)_minmax(0,1fr)_clamp(12rem,15vw,13.5rem)]">' +
    '<aside class="oe-doc-sidebar sticky top-[var(--oe-header-h)] hidden h-[calc(100dvh-var(--oe-header-h))] overflow-y-auto border-r border-border py-8 pr-4 pl-8 lg:block" aria-label="' +
    (zh ? '文档侧栏' : 'Documentation sidebar') +
    '" data-pagefind-ignore>' +
    nav +
    '</aside>' +
    '<main id="main-content" class="oe-doc-main min-w-0 px-0 py-6 pb-16 lg:py-13 lg:pr-[clamp(2rem,2.8vw,2.5rem)] lg:pl-[clamp(2rem,4.4vw,4rem)]" tabindex="-1">' +
    '<div class="oe-doc-article mx-auto max-w-[47.5rem]">' +
    '<span id="start" class="oe-anchor block scroll-mt-[calc(var(--oe-header-h)+1.5rem)]" tabindex="-1" aria-hidden="true"></span>' +
    '<span id="page-outline" class="oe-anchor block scroll-mt-[calc(var(--oe-header-h)+1.5rem)]" tabindex="-1" aria-hidden="true"></span>' +
    '<details class="oe-mobile-nav mb-6 rounded-xl border border-border bg-card lg:hidden" data-pagefind-ignore><summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-mono text-xs font-bold tracking-[0.12em] text-foreground uppercase [&::-webkit-details-marker]:hidden">' +
    (zh ? '浏览文档' : 'Browse documentation') +
    '<span aria-hidden="true" class="text-sm font-normal text-muted-foreground">⌄</span></summary>' +
    '<div class="px-3 pb-3">' +
    nav +
    '</div></details>' +
    '<nav class="oe-doc-breadcrumb mb-4 flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold tracking-[0.1em] text-muted-foreground uppercase" aria-label="' +
    (zh ? '面包屑' : 'Breadcrumb') +
    '" data-pagefind-ignore>' +
    '<a class="text-muted-foreground no-underline hover:text-foreground" href="' +
    escapeAttr(input.sectionHref) +
    '">' +
    escapeHtml(input.sectionLabel) +
    '</a><span aria-hidden="true">/</span><span aria-current="page">' +
    escapeHtml(input.title) +
    '</span></nav>' +
    '<header class="oe-doc-head mb-7 border-b border-border pb-6">' +
    '<h1 class="oe-doc-title text-[clamp(2rem,4vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.03em] break-words">' +
    escapeHtml(input.title) +
    '</h1>' +
    lede +
    metaLine +
    '</header>' +
    mobileRailHtml(outline, input.lang) +
    '<div class="docs-prose">' +
    notice +
    '<article data-pagefind-body="">' +
    input.html +
    '</article></div>' +
    pager +
    '</div></main>' +
    railHtml(outline, input.lang) +
    '</div>' +
    chromeFooterHtml(input.lang) +
    '</div>'
  );
}
