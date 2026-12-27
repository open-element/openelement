/**
 * The site's shared HTML chrome (header, footer, docs shell) as string builders.
 *
 * One owner for the header/footer/navigation markup used by the generated
 * documentation pages, the reference pages and the two home routes. Building
 * the shell here keeps the Oros-generated article HTML at exactly one
 * trusted-HTML sink; every authored string is escaped before it enters.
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
const MARK_SMALL =
  '<svg viewBox="0 0 32 32" width="22" height="22" fill="none" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M16 2A14 14 0 1 0 30 16Z M14 11A7 7 0 0 1 14 25A7 7 0 0 1 14 11Z"/></svg>';
const THEME_ICONS =
  '<svg class="oe-moon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z"/></svg>' +
  '<svg class="oe-sun" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1"/></svg>';

export function chromeHeaderHtml(lang: string, path?: string, alternate?: string): string {
  const zh = isZhLang(lang);
  const other = otherLang(lang);
  const alt = alternate ?? alternateSitePath(path ?? homeHref(lang));
  const active = headerNavHtml(lang, path);
  return (
    '<header class="oe-header">' +
    '<div class="mx-auto flex min-h-16 w-full max-w-[88rem] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-6">' +
    '<a class="oe-brand" href="' +
    escapeAttr(homeHref(lang)) +
    '" aria-label="' +
    (zh ? 'openElement 首页' : 'openElement home') +
    '"><span class="oe-brand-mark" aria-hidden="true">' +
    MARK +
    '</span><span>openElement</span></a>' +
    '<nav class="hidden items-center gap-0.5 md:flex" aria-label="' +
    (zh ? '主导航' : 'Primary') +
    '">' +
    active +
    '</nav>' +
    '<div class="ms-auto flex items-center gap-1.5">' +
    '<doc-search></doc-search>' +
    '<button type="button" class="oe-icon-button" data-theme-toggle hidden aria-label="' +
    (zh ? '切换主题' : 'Toggle theme') +
    '">' +
    THEME_ICONS +
    '</button>' +
    '<a class="oe-nav-link border border-border" href="' +
    escapeAttr(alt) +
    '" hreflang="' +
    LOCALE_HREFLANG[other] +
    '" lang="' +
    other +
    '">' +
    (zh ? 'English' : '中文') +
    '</a>' +
    '</div></div></header>'
  );
}

export function chromeFooterHtml(lang: string): string {
  const zh = isZhLang(lang);
  const repo = 'https://github.com/open-element/openelement';
  const start = sectionHref('/start/getting-started', lang);
  const core = sectionHref('/core/components', lang);
  const guides = sectionHref('/guides/styling', lang);
  const reference = sectionHref('/reference/element', lang);
  const migration = zh ? '/zh/guides/migration' : '/guides/migration';
  return (
    '<footer class="oe-footer">' +
    '<div class="mx-auto grid w-full max-w-[88rem] gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">' +
    '<div>' +
    '<a class="oe-brand" href="' +
    escapeAttr(homeHref(lang)) +
    '"><span class="oe-brand-mark" aria-hidden="true">' +
    MARK_SMALL +
    '</span><span>openElement</span></a>' +
    '<p class="mt-3 max-w-sm text-sm leading-relaxed">' +
    (zh
      ? '编译器优先的 Web Components 框架：默认输出 0-JS HTML，仅在交互处编译为原生 Custom Element。'
      : 'A compiler-first Web Components framework: 0-JS HTML by default, compiled Custom Elements where it moves.') +
    '</p></div>' +
    '<div><h2 class="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-foreground">' +
    (zh ? '文档' : 'Documentation') +
    '</h2><ul class="grid gap-2">' +
    '<li><a href="' +
    escapeAttr(start) +
    '">' +
    (zh ? '开始' : 'Start') +
    '</a></li>' +
    '<li><a href="' +
    escapeAttr(core) +
    '">' +
    (zh ? '核心' : 'Core') +
    '</a></li>' +
    '<li><a href="' +
    escapeAttr(guides) +
    '">' +
    (zh ? '指南' : 'Guides') +
    '</a></li>' +
    '<li><a href="' +
    escapeAttr(reference) +
    '">' +
    (zh ? '参考' : 'Reference') +
    '</a></li>' +
    '<li><a href="' +
    escapeAttr(migration) +
    '">' +
    (zh ? '从 Beta 2 迁移' : 'Migrate from Beta 2') +
    '</a></li>' +
    '</ul></div>' +
    '<div><h2 class="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-foreground">' +
    (zh ? '项目' : 'Project') +
    '</h2><ul class="grid gap-2">' +
    '<li><a href="' +
    repo +
    '">GitHub</a></li>' +
    '<li><a href="' +
    repo +
    '/blob/main/docs/agent-contract.md">' +
    (zh ? 'Agent 契约' : 'Agent contract') +
    '</a></li>' +
    '<li><a href="' +
    repo +
    '/blob/main/LICENSE">MIT License</a></li>' +
    '<li><a href="/llms.txt">llms.txt</a></li>' +
    '<li><a href="' +
    repo +
    '/blob/main/docs/adr/ADR-0200-module-boundaries.md">' +
    (zh ? '模块边界（ADR-0200）' : 'Module boundaries (ADR-0200)') +
    '</a></li>' +
    '</ul></div></div>' +
    '<div class="border-t border-border"><div class="mx-auto flex w-full max-w-[88rem] flex-col gap-1 px-4 py-4 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6">' +
    '<p>openElement · 1.0.0-beta.3</p>' +
    '<p>' +
    (zh
      ? '沿用浏览器标准：Custom Elements · Declarative Shadow DOM · Request/Response'
      : 'Built on browser standards: Custom Elements · Declarative Shadow DOM · Request/Response') +
    '</p></div></div></footer>'
  );
}

export interface DocShellInput {
  lang: string;
  path: string;
  alternate: string;
  title: string;
  sectionLabel: string;
  sectionHref: string;
  navGroups: readonly { group: string; items: readonly NavItem[] }[];
  /** Sanitized Oros article HTML or reference markup. */
  html: string;
  notice?: string;
  prev?: PagerLink;
  next?: PagerLink;
}

/** Full documentation shell markup — the one trusted HTML body per doc page. */
export function renderDocShell(input: DocShellInput): string {
  const zh = isZhLang(input.lang);
  const home = homeHref(input.lang);
  const nav = sidebarNavHtml(input.navGroups, input.path);
  const notice = input.notice
    ? '<aside class="archive-notice">' + escapeHtml(input.notice) + '</aside>'
    : '';
  const pager =
    input.prev || input.next
      ? '<nav class="oe-doc-pager" aria-label="' +
        (zh ? '上一页与下一页' : 'Previous and next') +
        '">' +
        (input.prev
          ? '<a href="' +
            escapeAttr(input.prev.href) +
            '"><span>' +
            (zh ? '上一篇' : 'Previous') +
            '</span><strong>' +
            escapeHtml(input.prev.label) +
            '</strong></a>'
          : '<span></span>') +
        (input.next
          ? '<a href="' +
            escapeAttr(input.next.href) +
            '"><span>' +
            (zh ? '下一篇' : 'Next') +
            '</span><strong>' +
            escapeHtml(input.next.label) +
            '</strong></a>'
          : '') +
        '</nav>'
      : '';
  return (
    '<div class="flex min-h-dvh flex-col">' +
    '<a class="skip-link" href="#main-content">' +
    (zh ? '跳到正文' : 'Skip to content') +
    '</a>' +
    chromeHeaderHtml(input.lang, input.path, input.alternate) +
    '<div class="oe-doc-shell mx-auto w-full max-w-[88rem] flex-1">' +
    '<aside class="oe-doc-sidebar">' +
    nav +
    '</aside>' +
    '<main id="main-content" class="oe-doc-main">' +
    '<div class="oe-doc-article">' +
    '<nav class="oe-doc-breadcrumb" aria-label="' +
    (zh ? '面包屑' : 'Breadcrumb') +
    '">' +
    '<a href="' +
    escapeAttr(home) +
    '">' +
    (zh ? '首页' : 'Home') +
    '</a><span aria-hidden="true">/</span>' +
    '<a href="' +
    escapeAttr(input.sectionHref) +
    '">' +
    escapeHtml(input.sectionLabel) +
    '</a><span aria-hidden="true">/</span>' +
    '<span>' +
    escapeHtml(input.title) +
    '</span></nav>' +
    '<details class="oe-doc-mobile-nav"><summary>' +
    (zh ? '文档导航' : 'Documentation menu') +
    '</summary>' +
    nav +
    '</details>' +
    '<h1 class="oe-doc-title">' +
    escapeHtml(input.title) +
    '</h1>' +
    '<div class="docs-prose">' +
    notice +
    '<article data-pagefind-body="">' +
    input.html +
    '</article></div>' +
    pager +
    '</div></main></div>' +
    chromeFooterHtml(input.lang) +
    '</div>'
  );
}
