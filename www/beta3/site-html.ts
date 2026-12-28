/**
 * The site's shared HTML chrome (header, footer, docs shell) as string builders.
 *
 * One owner for the header/footer/navigation markup used by the generated
 * documentation pages, the reference pages and the two home routes. Building
 * the shell here keeps the Oros-generated article HTML at exactly one
 * trusted-HTML sink; every authored string is escaped before it enters.
 *
 * The visual world is the pre-Beta-3 openElement site: a flat #f7f7f7 /
 * #0e0e0e canvas, near-black ink, hairline rules, Inter for reading and
 * JetBrains Mono for labels and code. The header carries the brand mark, the
 * centred section nav, search, theme controls, GitHub and the locale switch;
 * documentation pages are a three-column reading shell (grouped sidebar,
 * 47.5rem reading column, "On this page" rail).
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
  '<svg class="oe-moon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z"/></svg>' +
  '<svg class="oe-sun" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1"/></svg>';
const SYSTEM_ICON =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.6" y="2.4" width="12.8" height="8.8" rx="1.1"/><path d="M5.4 14h5.2M8 11.2V14"/></svg>';
const SEARCH_ICON =
  '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>';
const GITHUB_ICON =
  '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';
const MENU_ICON =
  '<svg class="oe-menu-open" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg>' +
  '<svg class="oe-menu-close" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg>';

const REPO = 'https://github.com/open-element/openelement';

/** The no-JS search fallback: a plain link to the reference index. */
export function searchFallbackHtml(lang: string): string {
  const zh = isZhLang(lang);
  return (
    '<a class="oe-search-trigger" href="' +
    escapeAttr(sectionHref('/reference/element/', lang)) +
    '" data-search-fallback aria-label="' +
    (zh
      ? '搜索文档（无 JavaScript 时浏览参考）'
      : 'Search docs (browse the reference without JavaScript)') +
    '">' +
    SEARCH_ICON +
    '<span class="oe-search-label">' +
    (zh ? '搜索' : 'Search') +
    '</span>' +
    '<kbd class="oe-search-kbd" aria-hidden="true">⌘K</kbd></a>'
  );
}

export function chromeHeaderHtml(lang: string, path?: string, alternate?: string): string {
  const zh = isZhLang(lang);
  const other = otherLang(lang);
  const alt = alternate ?? alternateSitePath(path ?? homeHref(lang));
  const active = headerNavHtml(lang, path);
  return (
    '<header class="oe-header" data-pagefind-ignore>' +
    '<div class="oe-wrap oe-header-inner">' +
    '<a class="oe-brand" href="' +
    escapeAttr(homeHref(lang)) +
    '" aria-label="' +
    (zh ? 'openElement 首页' : 'openElement home') +
    '"><span class="oe-brand-mark" aria-hidden="true">' +
    MARK +
    '</span><span class="oe-brand-name">openElement</span></a>' +
    '<nav class="oe-header-nav" aria-label="' +
    (zh ? '主导航' : 'Primary') +
    '">' +
    active +
    '</nav>' +
    '<div class="oe-header-actions">' +
    '<a class="oe-lang" href="' +
    escapeAttr(alt) +
    '" hreflang="' +
    LOCALE_HREFLANG[other] +
    '" lang="' +
    other +
    '">' +
    (zh ? 'English' : '中文') +
    '</a>' +
    '<doc-search>' +
    searchFallbackHtml(lang) +
    '</doc-search>' +
    '<button type="button" class="oe-icon-button" data-theme-toggle aria-label="' +
    (zh ? '切换浅色/深色主题' : 'Toggle light and dark theme') +
    '" title="' +
    (zh ? '切换浅色/深色主题' : 'Toggle light and dark theme') +
    '">' +
    THEME_ICONS +
    '</button>' +
    '<button type="button" class="oe-icon-button oe-system-button" data-theme-system aria-label="' +
    (zh ? '跟随系统主题' : 'Follow system theme') +
    '" aria-pressed="false" title="' +
    (zh ? '跟随系统主题' : 'Follow system theme') +
    '">' +
    SYSTEM_ICON +
    '</button>' +
    '<a class="oe-header-repo" href="' +
    REPO +
    '" target="_blank" rel="noopener noreferrer" aria-label="' +
    (zh ? 'GitHub 仓库' : 'GitHub repository') +
    '">' +
    GITHUB_ICON +
    '</a>' +
    '<details class="oe-site-menu">' +
    '<summary class="oe-menu-trigger" aria-label="' +
    (zh ? '打开导航菜单' : 'Open navigation menu') +
    '">' +
    MENU_ICON +
    '</summary>' +
    '<div class="oe-menu-panel"><nav aria-label="' +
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
  const start = sectionHref('/start/getting-started/', lang);
  const core = sectionHref('/core/components/', lang);
  const guides = sectionHref('/guides/styling/', lang);
  const reference = sectionHref('/reference/element/', lang);
  const errors = sectionHref('/reference/errors/', lang);
  const migration = sectionHref('/guides/migration/', lang);
  return (
    '<footer class="oe-footer" data-pagefind-ignore>' +
    '<div class="oe-wrap oe-footer-grid">' +
    '<nav aria-label="' +
    (zh ? '文档链接' : 'Documentation links') +
    '"><p class="oe-footer-label">' +
    (zh ? '文档' : 'Docs') +
    '</p>' +
    '<a href="' +
    escapeAttr(start) +
    '">' +
    (zh ? '快速开始' : 'Getting started') +
    '</a>' +
    '<a href="' +
    escapeAttr(core) +
    '">' +
    (zh ? '核心概念' : 'Core concepts') +
    '</a>' +
    '<a href="' +
    escapeAttr(guides) +
    '">' +
    (zh ? '指南' : 'Guides') +
    '</a>' +
    '<a href="' +
    escapeAttr(reference) +
    '">' +
    (zh ? 'API 参考' : 'API reference') +
    '</a>' +
    '<a href="' +
    escapeAttr(errors) +
    '">' +
    (zh ? '错误代码' : 'Error codes') +
    '</a>' +
    '<a href="' +
    escapeAttr(migration) +
    '">' +
    (zh ? '从 Beta 2 迁移' : 'Migrate from Beta 2') +
    '</a>' +
    '</nav>' +
    '<nav aria-label="' +
    (zh ? '项目' : 'Project') +
    '"><p class="oe-footer-label">' +
    (zh ? '项目' : 'Project') +
    '</p>' +
    '<a href="' +
    REPO +
    '">GitHub</a>' +
    '<a href="' +
    REPO +
    '/blob/main/docs/agent-contract.md">' +
    (zh ? 'Agent 契约' : 'Agent contract') +
    '</a>' +
    '<a href="/llms.txt">llms.txt</a>' +
    '<a href="' +
    REPO +
    '/releases">' +
    (zh ? '发布说明' : 'Release notes') +
    '</a>' +
    '<a href="' +
    REPO +
    '/blob/main/oros/CHANGELOG.md">Oros 0.3.0</a>' +
    '</nav>' +
    '</div>' +
    '<div class="oe-wrap oe-footer-bottom">' +
    '<span>© 2026 openElement</span>' +
    '<a href="' +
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
  /** Sanitized Oros article HTML or reference markup. */
  html: string;
  outline?: readonly OutlineItem[];
  notice?: string;
  prev?: PagerLink;
  next?: PagerLink;
}

function railLinksHtml(outline: readonly OutlineItem[], lang: string): string {
  const zh = isZhLang(lang);
  const items: OutlineItem[] = [
    { id: 'start', label: zh ? '概览' : 'Overview', level: 2 },
    ...outline,
  ];
  return items
    .map(
      (item) =>
        '<a href="#' +
        escapeAttr(item.id) +
        '" data-rail-link' +
        (item.level === 3 ? ' data-depth="3"' : '') +
        '>' +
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
    '<aside class="oe-doc-rail" aria-label="' +
    label +
    '" data-pagefind-ignore>' +
    '<p class="oe-rail-label">' +
    label +
    '</p>' +
    '<nav aria-label="' +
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
    '<details class="oe-rail-mobile" data-pagefind-ignore>' +
    '<summary><span>' +
    label +
    '</span><span class="oe-rail-mobile-current" data-rail-current>' +
    (zh ? '概览' : 'Overview') +
    '</span></summary>' +
    '<nav aria-label="' +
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
    ? '<aside class="archive-notice">' + escapeHtml(input.notice) + '</aside>'
    : '';
  const lede = input.lede ? '<p class="oe-doc-lede">' + escapeHtml(input.lede) + '</p>' : '';
  const metaLine = input.metaLine
    ? '<p class="oe-doc-meta">' + escapeHtml(input.metaLine) + '</p>'
    : '';
  const pager =
    input.prev || input.next
      ? '<nav class="oe-doc-pager" aria-label="' +
        (zh ? '上一页与下一页' : 'Previous and next') +
        '" data-pagefind-ignore>' +
        (input.prev
          ? '<a class="oe-pager-prev" href="' +
            escapeAttr(input.prev.href) +
            '"><span class="oe-pager-kicker">← ' +
            (zh ? '上一篇' : 'Previous') +
            '</span><strong>' +
            escapeHtml(input.prev.label) +
            '</strong></a>'
          : '<span></span>') +
        (input.next
          ? '<a class="oe-pager-next" href="' +
            escapeAttr(input.next.href) +
            '"><span class="oe-pager-kicker">' +
            (zh ? '下一篇' : 'Next') +
            ' →</span><strong>' +
            escapeHtml(input.next.label) +
            '</strong></a>'
          : '') +
        '</nav>'
      : '';
  return (
    '<div class="oe-shell">' +
    '<a class="skip-link" href="#main-content">' +
    (zh ? '跳到正文' : 'Skip to content') +
    '</a>' +
    chromeHeaderHtml(input.lang, input.path, input.alternate) +
    '<div class="oe-doc-shell">' +
    '<aside class="oe-doc-sidebar" data-pagefind-ignore>' +
    nav +
    '</aside>' +
    '<main id="main-content" class="oe-doc-main" tabindex="-1">' +
    '<div class="oe-doc-article">' +
    '<span id="start" class="oe-anchor" tabindex="-1" aria-hidden="true"></span>' +
    '<details class="oe-mobile-nav" data-pagefind-ignore><summary>' +
    (zh ? '浏览文档' : 'Browse documentation') +
    '</summary>' +
    nav +
    '</details>' +
    '<nav class="oe-doc-breadcrumb" aria-label="' +
    (zh ? '面包屑' : 'Breadcrumb') +
    '" data-pagefind-ignore>' +
    '<a href="' +
    escapeAttr(input.sectionHref) +
    '">' +
    escapeHtml(input.sectionLabel) +
    '</a><span aria-hidden="true">/</span><span aria-current="page">' +
    escapeHtml(input.title) +
    '</span></nav>' +
    '<header class="oe-doc-head">' +
    '<h1 class="oe-doc-title">' +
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
