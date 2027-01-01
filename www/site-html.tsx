/**
 * The site's shared chrome as server TSX components.
 *
 * One owner for the header, footer, navigation and documentation shell used by
 * the generated documentation pages, reference pages, static hub pages, home
 * routes and the error documents. Styling is Tailwind v4 + Basecoat (Nova).
 */
import type { TrustedHtml } from '@openelement/element';
import {
  alternateSitePath,
  homeHref,
  isZhLang,
  LOCALE_HREFLANG,
  otherLang,
  sectionHref,
  type HeaderNavItem,
  type NavItem,
  type RailItem,
} from './navigation.ts';

const REPO = 'https://github.com/open-element/openelement';
const WRAP = 'mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]';
const FOOTER_LINK =
  'block py-1 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground';
const PAGER_LINK =
  'block rounded-xl border border-border px-5 py-4 text-foreground no-underline transition-colors hover:border-foreground';

export function SiteHeader(props: {
  lang: string;
  path?: string;
  alternate?: string;
  headerItems: readonly HeaderNavItem[];
}) {
  const zh = isZhLang(props.lang);
  const other = otherLang(props.lang);
  const alt = props.alternate ?? alternateSitePath(props.path ?? homeHref(props.lang));
  const themeLabel = zh ? '主题' : 'Theme';
  const toggleLabel = zh ? '切换浅色/深色主题' : 'Toggle light and dark theme';
  const systemLabel = zh ? '跟随系统主题' : 'Follow system theme';
  const searchHref = sectionHref('/reference/', props.lang);
  const hreflang = LOCALE_HREFLANG[other];
  const repoHref = REPO;
  const homeUrl = homeHref(props.lang);
  return (
    <header
      class='oe-header sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur-md'
      data-pagefind-ignore
    >
      <div class='oe-header-inner mx-auto grid min-h-[var(--oe-header-h)] w-full max-w-[78rem] grid-cols-[1fr_auto] items-center gap-0.5 px-1.5 min-[480px]:gap-2 min-[480px]:px-2 min-[900px]:grid-cols-[1fr_auto_1fr]'>
        <a
          class='oe-brand inline-flex min-h-11 min-w-0 items-center gap-1.5 justify-self-start text-base font-bold tracking-[-0.02em] text-foreground no-underline max-[480px]:gap-1.5 max-[399px]:gap-1'
          href={homeUrl}
          aria-label={zh ? 'openElement 首页' : 'openElement home'}
        >
          <span class='inline-flex shrink-0 text-foreground' aria-hidden='true'>
            <svg viewBox='0 0 32 32' width='26' height='26' fill='none' aria-hidden='true'>
              <path
                fill='currentColor'
                fill-rule='evenodd'
                d='M16 2A14 14 0 1 0 30 16Z M14 11A7 7 0 0 1 14 25A7 7 0 0 1 14 11Z'
              />
            </svg>
          </span>
          <span class='leading-none max-[389px]:hidden'>openElement</span>
        </a>
        <nav
          class='oe-header-nav hidden items-center justify-center gap-1 min-[900px]:flex'
          aria-label={zh ? '主导航' : 'Primary'}
        >
          {props.headerItems.map((item) => (
            <a key={item.key} class={item.className} href={item.href} aria-current={item.current}>
              {item.label}
            </a>
          ))}
        </nav>
        <div class='oe-header-actions flex items-center gap-0.5 justify-self-end min-[900px]:gap-1'>
          <a
            class='oe-lang btn h-9 rounded-lg px-2.5 font-mono text-xs font-normal max-[399px]:px-2'
            data-variant='ghost'
            data-size='sm'
            href={alt}
            hreflang={hreflang}
            lang={other}
            aria-label={zh ? 'English' : undefined}
          >
            {props.lang === 'zh' ? <span class='oe-locale-full'>English</span> : <span>中文</span>}
            {props.lang === 'zh' ? <span class='oe-locale-short'>EN</span> : null}
          </a>
          <doc-search class='inline-flex items-center'>
            <a
              class='oe-search-trigger btn h-9 gap-1.5 rounded-lg px-2 font-mono text-xs'
              data-variant='ghost'
              data-size='sm'
              href={searchHref}
              data-search-fallback
              aria-label={
                zh
                  ? '搜索文档 ⌘K — 无 JavaScript 时浏览参考'
                  : 'Search docs ⌘K — browse the reference without JavaScript'
              }
            >
              <svg
                class='size-[15px]'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.4'
                stroke-linecap='round'
                aria-hidden='true'
              >
                <circle cx='7' cy='7' r='4.5' />
                <path d='m10.5 10.5 3 3' />
              </svg>
              <kbd
                class='oe-search-kbd kbd hidden h-6 min-w-7 rounded-md border border-border bg-transparent px-1.5 font-mono text-[11px] font-normal text-muted-foreground sm:inline-flex'
                aria-hidden='true'
              >
                ⌘K
              </kbd>
            </a>
          </doc-search>
          <div
            class='oe-theme-controls inline-flex items-center gap-0.5 min-[900px]:gap-1'
            role='group'
            aria-label={themeLabel}
          >
            <button
              type='button'
              class='oe-icon-button btn size-9 rounded-full p-0'
              data-variant='ghost'
              data-size='icon'
              data-theme-toggle
              aria-label={toggleLabel}
              title={toggleLabel}
            >
              <svg
                class='oe-moon size-4'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.25'
                stroke-linecap='round'
                stroke-linejoin='round'
                aria-hidden='true'
              >
                <path d='M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z' />
              </svg>
              <svg
                class='oe-sun hidden size-4 dark:block'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.25'
                stroke-linecap='round'
                stroke-linejoin='round'
                aria-hidden='true'
              >
                <circle cx='8' cy='8' r='3' />
                <path d='M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1' />
              </svg>
            </button>
            <button
              type='button'
              class='oe-system-button btn size-9 rounded-full p-0'
              data-variant='ghost'
              data-size='icon'
              data-theme-system
              aria-label={systemLabel}
              aria-pressed='false'
              title={systemLabel}
            >
              <svg
                class='size-4'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.25'
                stroke-linecap='round'
                stroke-linejoin='round'
                aria-hidden='true'
              >
                <rect x='1.6' y='2.4' width='12.8' height='8.8' rx='1.1' />
                <path d='M5.4 14h5.2M8 11.2V14' />
              </svg>
            </button>
          </div>
          <a
            class='oe-header-repo btn inline-flex size-9 rounded-full p-0 max-[359px]:hidden'
            data-variant='ghost'
            data-size='icon'
            href={repoHref}
            target='_blank'
            rel='noopener noreferrer'
            aria-label={zh ? 'GitHub 仓库（新窗口打开）' : 'GitHub repository (opens in new tab)'}
          >
            <svg class='size-5' viewBox='0 0 16 16' fill='currentColor' aria-hidden='true'>
              <path d='M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z' />
            </svg>
          </a>
          <details class='oe-site-menu relative min-[900px]:hidden'>
            <summary
              class='oe-menu-trigger btn size-9 list-none rounded-lg p-0 [&::-webkit-details-marker]:hidden'
              data-variant='outline'
              data-size='icon'
              aria-label={zh ? '导航菜单' : 'Navigation menu'}
            >
              <svg
                class='oe-menu-open size-[18px]'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.4'
                stroke-linecap='round'
                aria-hidden='true'
              >
                <path d='M2 4h12M2 8h12M2 12h12' />
              </svg>
              <svg
                class='oe-menu-close size-[18px]'
                viewBox='0 0 16 16'
                fill='none'
                stroke='currentColor'
                stroke-width='1.4'
                stroke-linecap='round'
                aria-hidden='true'
              >
                <path d='M3 3l10 10M13 3L3 13' />
              </svg>
            </summary>
            <div class='oe-menu-panel absolute top-[calc(100%+0.5rem)] end-0 z-50 min-w-52 rounded-xl border border-border bg-card p-2 shadow-lg'>
              <nav class='grid gap-0.5' aria-label={zh ? '移动端导航' : 'Mobile navigation'}>
                {props.headerItems.map((item) => (
                  <a
                    key={item.key}
                    class={item.className}
                    href={item.href}
                    aria-current={item.current}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter(props: { lang: string }) {
  const zh = isZhLang(props.lang);
  const docsHref = sectionHref('/docs/', props.lang);
  const startHref = sectionHref('/start/getting-started/', props.lang);
  const referenceHref = sectionHref('/reference/', props.lang);
  const errorsHref = sectionHref('/errors/', props.lang);
  const blogHref = sectionHref('/blog/', props.lang);
  const changelogHref = sectionHref('/changelog/', props.lang);
  const contributingHref = sectionHref('/contributing/', props.lang);
  const roadmapHref = sectionHref('/roadmap/', props.lang);
  const discussionsHref = REPO + '/discussions';
  const licenseHref = REPO + '/blob/main/LICENSE';
  const footerLink = FOOTER_LINK;
  const footerGrid = `${WRAP} grid grid-cols-2 gap-6 px-0 py-8 sm:px-8 md:gap-12 md:py-10`;
  const footerBar = `${WRAP} flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-[13px]`;
  return (
    <footer
      class='oe-footer border-t border-border bg-background text-sm text-muted-foreground'
      data-pagefind-ignore
    >
      <div class={footerGrid}>
        <nav aria-label={zh ? '文档链接' : 'Documentation links'}>
          <p class='oe-footer-label mb-4 text-sm font-semibold text-foreground'>
            {zh ? '文档' : 'Docs'}
          </p>
          <ul class='m-0 list-none p-0' role='list'>
            <li>
              <a class={footerLink} href={docsHref}>
                {zh ? '文档首页' : 'Documentation'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={startHref}>
                {zh ? '快速开始' : 'Getting Started'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={referenceHref}>
                {zh ? 'API 参考' : 'API Reference'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={errorsHref}>
                {zh ? '错误代码' : 'Error Codes'}
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label={zh ? '项目链接' : 'Project links'}>
          <p class='oe-footer-label mb-4 text-sm font-semibold text-foreground'>
            {zh ? '项目' : 'Project'}
          </p>
          <ul class='m-0 list-none p-0' role='list'>
            <li>
              <a class={footerLink} href={blogHref}>
                {zh ? '博客' : 'Blog'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={changelogHref}>
                {zh ? '更新日志' : 'Changelog'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={contributingHref}>
                {zh ? '贡献指南' : 'Contributing'}
              </a>
            </li>
            <li>
              <a class={footerLink} href={roadmapHref}>
                {zh ? '路线图' : 'Roadmap'}
              </a>
            </li>
            <li>
              <a
                class={footerLink}
                href={discussionsHref}
                target='_blank'
                rel='noopener noreferrer'
              >
                {zh ? 'GitHub 讨论' : 'GitHub Discussions'}
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div class={footerBar}>
        <span>© 2026–present openElement</span>
        <a
          class='text-inherit underline underline-offset-4 hover:text-foreground'
          href={licenseHref}
        >
          MIT License
        </a>
      </div>
    </footer>
  );
}

export function SidebarNav(props: {
  label: string;
  groups: readonly { group: string; items: readonly NavItem[] }[];
}) {
  return (
    <nav class='oe-doc-nav' aria-label={props.label}>
      {props.groups.map((group) => (
        <section key={group.group} class='oe-nav-group mb-6'>
          <p class='oe-nav-group-label mb-1.5 ps-3 font-mono text-[11px] font-bold tracking-[0.16em] text-muted-foreground uppercase'>
            {group.group}
          </p>
          <ul class='m-0 list-none p-0' role='list'>
            {group.items.map((item) => (
              <li key={item.href}>
                <a
                  class='oe-doc-nav-link -ms-3 block border-s-2 border-transparent py-1.5 pe-2 ps-3 text-[13.5px] leading-[1.45] text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground'
                  href={item.href}
                  aria-current={item.current}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

export interface DocShellProps {
  lang: string;
  path: string;
  alternate: string;
  title: string;
  lede?: string;
  metaLine?: string;
  sectionLabel: string;
  sectionHref: string;
  navGroups: readonly { group: string; items: readonly NavItem[] }[];
  headerItems: readonly HeaderNavItem[];
  rail: readonly RailItem[];
  showRail?: boolean;
  prevHref?: string;
  prevLabel?: string;
  nextHref?: string;
  nextLabel?: string;
  showPager?: boolean;
  editHref?: string;
  body?: TrustedHtml;
  children?: string;
}

export default function DocShell(props: DocShellProps) {
  const zh = isZhLang(props.lang);
  const railLabel = zh ? '本页目录' : 'On this page';
  const pagerPrevClass = 'oe-pager-prev ' + PAGER_LINK;
  const pagerNextClass = 'oe-pager-next ' + PAGER_LINK + ' sm:col-start-2 sm:text-end';
  const railMobileClass = props.showRail
    ? 'oe-rail-mobile mb-7 rounded-xl border border-border bg-card lg:hidden'
    : 'oe-rail-mobile hidden';
  const railAsideClass = props.showRail
    ? 'oe-doc-rail sticky top-[var(--oe-header-h)] hidden max-h-[calc(100dvh-var(--oe-header-h))] self-start overflow-y-auto py-14 lg:block'
    : 'oe-doc-rail hidden';
  return (
    <div class='oe-shell flex min-h-dvh flex-col bg-background text-foreground'>
      <a class='skip-link' href='#main-content'>
        {zh ? '跳到正文' : 'Skip to content'}
      </a>
      <SiteHeader
        lang={props.lang}
        path={props.path}
        alternate={props.alternate}
        headerItems={props.headerItems}
      />
      <div class='oe-doc-shell mx-auto grid w-[min(78rem,calc(100%-2*var(--site-gutter)))] grid-cols-1 items-start lg:grid-cols-[clamp(12.5rem,18vw,16.5rem)_minmax(0,1fr)_clamp(12rem,15vw,13.5rem)]'>
        <details
          class='oe-doc-sidebar border-b border-border lg:sticky lg:top-[var(--oe-header-h)] lg:h-[calc(100dvh-var(--oe-header-h))] lg:overflow-y-auto lg:border-e lg:border-b-0 lg:py-8 lg:pe-4 lg:ps-8'
          open
          data-pagefind-ignore
        >
          <summary class='oe-doc-sidebar-summary flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 border-b border-border px-4 py-3 font-mono text-xs font-bold tracking-[0.12em] text-foreground uppercase [&::-webkit-details-marker]:hidden lg:hidden'>
            <span>{zh ? '浏览文档' : 'Browse documentation'}</span>
            <span aria-hidden='true' class='text-sm font-normal text-muted-foreground'>
              ⌄
            </span>
          </summary>
          <div class='oe-doc-sidebar-body px-4 py-3 lg:px-0 lg:py-0'>
            <SidebarNav label={zh ? '文档导航' : 'Documentation'} groups={props.navGroups} />
          </div>
        </details>
        <main
          id='main-content'
          class='oe-doc-main min-w-0 px-0 py-6 pb-16 lg:py-13 lg:pe-[clamp(2rem,2.8vw,2.5rem)] lg:ps-[clamp(2rem,4.4vw,4rem)]'
          tabindex='-1'
        >
          <div class='oe-doc-article mx-auto max-w-[47.5rem]'>
            <span
              id='start'
              class='oe-anchor block scroll-mt-[calc(var(--oe-header-h)+1.5rem)]'
            ></span>
            <span
              id='page-outline'
              class='oe-anchor block scroll-mt-[calc(var(--oe-header-h)+1.5rem)]'
            ></span>
            <nav
              class='oe-doc-breadcrumb mb-4 flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold tracking-[0.1em] text-muted-foreground uppercase'
              aria-label={zh ? '面包屑' : 'Breadcrumb'}
              data-pagefind-ignore
            >
              <a
                class='text-muted-foreground no-underline hover:text-foreground'
                href={props.sectionHref}
              >
                {props.sectionLabel}
              </a>
              <span aria-hidden='true'>/</span>
              <span aria-current='page'>{props.title}</span>
            </nav>
            <header class='oe-doc-head mb-7 border-b border-border pb-6'>
              <h1 class='oe-doc-title text-[clamp(2rem,4vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.03em] break-words'>
                {props.title}
              </h1>
              {props.lede ? (
                <p class='oe-doc-lede mt-4 max-w-[40rem] text-lg leading-relaxed text-muted-foreground'>
                  {props.lede}
                </p>
              ) : null}
              {props.metaLine ? (
                <p class='oe-doc-meta mt-3 font-mono text-xs text-muted-foreground'>
                  {props.metaLine}
                </p>
              ) : null}
            </header>
            <details class={railMobileClass} data-pagefind-ignore>
              <summary class='flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden'>
                <span>{railLabel}</span>
                <span
                  class='ms-auto text-[13px] font-normal text-muted-foreground'
                  data-rail-current
                >
                  {zh ? '概览' : 'Overview'}
                </span>
              </summary>
              <nav class='px-3 pb-3' aria-label={railLabel}>
                <ul class='m-0 grid list-none gap-0.5 p-0' role='list'>
                  {props.rail.map((item) => (
                    <li key={item.href}>
                      <a class={item.className} href={item.href} data-rail-link>
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </details>
            <div class='docs-prose'>
              {props.body ? (
                <article data-pagefind-body='' innerHTML={props.body} trustedHtml />
              ) : (
                <article data-pagefind-body=''>{props.children}</article>
              )}
            </div>
            {props.showPager ? (
              <nav
                class='oe-doc-pager mt-12 grid grid-cols-1 gap-4 border-t border-border pt-6 sm:grid-cols-2'
                aria-label={zh ? '上一页与下一页' : 'Previous and next'}
                data-pagefind-ignore
              >
                {props.prevHref ? (
                  <a class={pagerPrevClass} href={props.prevHref}>
                    <span class='mb-1 block font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase'>
                      ← {zh ? '上一篇' : 'Previous'}
                    </span>
                    <strong class='block text-[15px] font-semibold'>{props.prevLabel}</strong>
                  </a>
                ) : (
                  <span></span>
                )}
                {props.nextHref ? (
                  <a class={pagerNextClass} href={props.nextHref}>
                    <span class='mb-1 block font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase'>
                      {zh ? '下一篇' : 'Next'} →
                    </span>
                    <strong class='block text-[15px] font-semibold'>{props.nextLabel}</strong>
                  </a>
                ) : null}
              </nav>
            ) : null}
            {props.editHref ? (
              <p class='oe-edit-page mt-8 text-sm text-muted-foreground' data-pagefind-ignore>
                <a
                  class='inline-flex min-h-11 items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground'
                  href={props.editHref}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  {zh ? '在 GitHub 上编辑此页' : 'Edit this page on GitHub'}
                  <span aria-hidden='true'>↗</span>
                </a>
              </p>
            ) : null}
          </div>
        </main>
        <aside class={railAsideClass} data-pagefind-ignore>
          <p class='oe-rail-label mb-3 font-mono text-[11px] font-bold tracking-[0.14em] text-muted-foreground uppercase'>
            {railLabel}
          </p>
          <nav class='grid gap-0.5' aria-label={railLabel}>
            <ul class='m-0 grid list-none gap-0.5 p-0' role='list'>
              {props.rail.map((item) => (
                <li key={item.href}>
                  <a class={item.className} href={item.href} data-rail-link>
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
      </div>
      <SiteFooter lang={props.lang} />
    </div>
  );
}
