/**
 * app/layout.tsx — the site shell as the compiled layout convention (#1569).
 *
 * The convention path is the whole registration: the build finds this module,
 * registers its compiled class under the `app-layout` tag, and renders EVERY
 * page inside it, projecting the page's render into the default <slot> — the
 * same wrap channel #1568 proved for template pages, at SSG and request time
 * (packages/router document-runtime.ts `renderLayout`). The former
 * `open-layout` app-shell island retires with its openelement.config.ts
 * `layout:` block; a compiled component with no island declaration ships zero
 * client JS.
 *
 * The default (light) root is load-bearing: the shell's styling channel is
 * the linked document stylesheets — Tailwind utilities and the authored rules
 * in www/assets/site-chrome.css — which match only in light DOM. The former
 * shadow-root sheet channel has no successor here: its rules moved into
 * site-chrome.css with the template-shell migration.
 *
 * Nav data is imported directly (the convention hands the layout no props of
 * its own): the generated nav modules stay the one policy home, and the
 * chrome builders in site-ui/open-layout-navigation.ts keep deriving the
 * decorated rows exactly as they did for the compiled island. The chrome
 * micro-islands (open-search, the theme control pair, open-site-menu) keep
 * their server render through the compiled serializer; their authored rules
 * live in the linked document stylesheet.
 */
import { defineIslandConfig } from '@openelement/router';
import '@openelement/ui/open-theme-toggle';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from './site-ui/i18n.ts';
import { headerNav, navSections } from './data/_generated-nav-data.ts';
import {
  buildSidebarRows,
  type DecoratedHeaderNavLink,
  decorateHeaderNav,
  footerColumn,
  type FooterLink,
  layoutChromeStrings,
  localeSwitchLabel,
  localeSwitchPath,
  localeSwitchScopeNote,
  REPOSITORY_URL,
  showsDocumentationSidebar,
  type SidebarRow,
} from './site-ui/open-layout-navigation.ts';
import { searchChromeStrings } from './site-ui/chrome-strings.ts';
import { normalizeSiteHref, siteHref } from './site-ui/site-url.ts';
import './islands/open-search.tsx';
import './islands/open-site-menu.ts';

/**
 * THE SITE LAYOUT — generated-element lane (2026-11-20 migration).
 *
 * The convention layout keeps its tag from the router constant
 * (`CONVENTION_LAYOUT_TAG`, D-M1), and the entry registers it through the
 * generated host PAIR channel (the layout-pair slice). The `computed` fields
 * are the lane's `computed` intrinsic — derived nodes the compiler creates in the
 * retained setup factory (ADR-0183 D-4).
 *
 * The chrome micro-islands inside this markup are DASH tags, so the SSR
 * producer routes each through the render's nested-host expander (the
 * nested-expansion slice): they come out as DSD exactly as they did under the
 * class lane, and an un-admitted tag would keep its literal bytes.
 * `open-site-menu` and `open-search` are light-root islands; they stay in the
 * document tree, where the header rules can reach them. The theme pair renders
 * both controls in every locale with `hidden` on the inactive one:
 * `open-theme-toggle` is the package control (correct English name), and the
 * plain `.oe-theme-control` button is the zh control that can carry a localized
 * accessible name; the menu controller wires its click behaviour.
 */

export const openElement = defineIslandConfig({
  tag: 'app-layout',
  hydrate: 'none',
  properties: {
    currentPath: { default: '' },
    siteName: { default: 'openElement' },
    homeHref: { reflect: true, default: '/' },
    // Locale facts have ONE owner, www/app/site-ui/i18n.ts, and this module reads
    // them directly: the body falls back to SITE_DEFAULT_LOCALE and passes
    // SITE_LOCALES to the chrome builders, so the sidecar declares no locale
    // default and no locale list (a sidecar default MUST be a static literal —
    // compiler semantic-ir/generated-element/island-property-table.ts — so a
    // second spelling here could only drift silently). The router still passes
    // `locale` per render; the row just has no invented default.
    locale: {},
    home: { reflect: true, default: false },
  },
});

function Layout(props: {
  currentPath: string;
  siteName: string;
  homeHref: string;
  locale: string;
  home: boolean;
}) {
  // Server-only layout (`hydrate: 'none'`): setup runs once per SSR render
  // and ships zero client JS, so derived locals read directly in JSX without
  // `computed()` wrappers.
  const locale = props.locale || SITE_DEFAULT_LOCALE;
  const chrome = layoutChromeStrings(locale);
  const searchChrome = searchChromeStrings(locale);
  const docs = footerColumn(locale, SITE_LOCALES, 'docs');
  const project = footerColumn(locale, SITE_LOCALES, 'project');
  const sidebar: SidebarRow[] =
    props.home || !showsDocumentationSidebar(props.currentPath, SITE_LOCALES)
      ? []
      : buildSidebarRows(navSections, props.currentPath, locale, SITE_LOCALES);
  const homeHrefCanonical = normalizeSiteHref(props.homeHref);
  const headerNavItems: DecoratedHeaderNavLink[] = decorateHeaderNav(
    headerNav,
    props.currentPath,
    locale,
    SITE_LOCALES,
  );
  const switchLocaleHref = localeSwitchPath(
    props.currentPath || '/',
    locale,
    SITE_LOCALES,
    SITE_DEFAULT_LOCALE,
  );
  const switchLocaleLabel = localeSwitchLabel(locale);
  const switchLocaleShort = locale === 'zh' ? 'EN' : '中文';
  const switchLocaleNote = localeSwitchScopeNote(locale);
  const sidebarHidden = sidebar.length === 0;
  const searchDocsHref = siteHref('/docs', locale);
  const footerDocsLinks: FooterLink[] = docs.links;
  const footerProjectLinks: FooterLink[] = project.links;

  return (
    <div class='flex min-h-screen flex-col bg-background font-sans text-foreground antialiased oe-shell'>
      <a
        class='sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:start-4 focus-visible:z-[200] focus-visible:rounded-lg focus-visible:border focus-visible:border-border focus-visible:bg-popover focus-visible:px-4 focus-visible:py-2 focus-visible:font-mono focus-visible:text-(length:--text-xs) focus-visible:text-foreground focus-visible:no-underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[3px]'
        href='#main-content'
        data-pagefind-ignore
      >
        {chrome.skipToMain}
      </a>
      <header
        class='oe-site-header sticky top-0 z-[100] border-b border-border bg-(--nav-bg) transition-[background,border-color,box-shadow,padding] duration-[320ms] ease-out print:hidden!'
        data-pagefind-ignore
      >
        <div class='oe-header-inner'>
          <a
            class='oe-brand group w-fit text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[3px]'
            href={homeHrefCanonical}
            aria-label={props.siteName}
          >
            <span
              class='oe-brand-mark inline-flex shrink-0 items-center justify-center self-center text-foreground transition-[transform] [view-transition-name:open-brand-mark] group-hover:-translate-y-px'
              aria-hidden='true'
            >
              {/* Match the mount and bore contours in www/public/brand/mark.svg. */}
              <svg
                class='block'
                viewBox='0 0 32 32'
                fill='none'
                aria-hidden='true'
                focusable='false'
              >
                <path
                  fill='currentColor'
                  fill-rule='evenodd'
                  d='M16 2A14 14 0 1 0 30 16Z M14 11A7 7 0 0 1 14 25A7 7 0 0 1 14 11Z'
                />
              </svg>
            </span>
            <span class='oe-brand-name' aria-hidden='true'>
              {props.siteName}
            </span>
          </a>
          <nav
            class='hidden items-center justify-center gap-1 min-[900px]:flex'
            aria-label={chrome.primaryNavLabel}
          >
            {headerNavItems.map((link) => (
              <a
                key={link.key}
                class='rounded-md px-4 py-2 font-mono text-(length:--text-xs) tracking-[0.02em] font-medium text-(--nav-link-color) no-underline transition-[color,background,transform] duration-200 ease-out hover:-translate-y-px hover:bg-primary/10 hover:text-(--nav-link-hover)'
                href={link.href}
                aria-current={link.current}
                rel='noopener noreferrer'
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div class='oe-header-actions ms-auto'>
            <span
              class='oe-theme-controls'
              role='group'
              aria-label={chrome.themeGroupLabel}
              data-theme-group
              data-theme-label-light={chrome.themeGroupLight}
              data-theme-label-dark={chrome.themeGroupDark}
              data-theme-label-system={chrome.themeGroupSystem}
            >
              <button
                type='button'
                class='oe-theme-control'
                hidden={locale !== 'zh'}
                aria-label={chrome.themeToggleLabel}
                title={chrome.themeToggleLabel}
                data-theme='dark'
              >
                <svg
                  class='oe-theme-icon oe-theme-icon-sun'
                  viewBox='0 0 16 16'
                  fill='none'
                  stroke='currentColor'
                  stroke-width='1.2'
                  stroke-linecap='round'
                  aria-hidden='true'
                  focusable='false'
                >
                  <circle cx='8' cy='8' r='3'></circle>
                  <line x1='8' y1='1' x2='8' y2='3'></line>
                  <line x1='8' y1='13' x2='8' y2='15'></line>
                  <line x1='1' y1='8' x2='3' y2='8'></line>
                  <line x1='13' y1='8' x2='15' y2='8'></line>
                  <line x1='3.05' y1='3.05' x2='4.46' y2='4.46'></line>
                  <line x1='11.54' y1='11.54' x2='12.95' y2='12.95'></line>
                  <line x1='3.05' y1='12.95' x2='4.46' y2='11.54'></line>
                  <line x1='11.54' y1='4.46' x2='12.95' y2='3.05'></line>
                </svg>
                <svg
                  class='oe-theme-icon oe-theme-icon-moon'
                  viewBox='0 0 16 16'
                  fill='none'
                  stroke='currentColor'
                  stroke-width='1.2'
                  stroke-linecap='round'
                  aria-hidden='true'
                  focusable='false'
                >
                  <path d='M13.5 9.14A5.5 5.5 0 0 1 6.86 2.5 5.5 5.5 0 1 0 13.5 9.14Z'></path>
                </svg>
              </button>
              <open-theme-toggle
                hidden={locale === 'zh'}
                title={chrome.themeToggleLabel}
              ></open-theme-toggle>
              <button
                type='button'
                class='oe-theme-system'
                aria-label={chrome.themeSystemLabel}
                aria-description={chrome.themeSystemDescription}
                title={chrome.themeSystemLabel}
                aria-pressed='false'
                data-theme-system
              >
                <svg
                  class='oe-theme-system-glyph'
                  viewBox='0 0 16 16'
                  fill='none'
                  stroke='currentColor'
                  stroke-width='1.2'
                  stroke-linecap='round'
                  stroke-linejoin='round'
                  aria-hidden='true'
                  focusable='false'
                >
                  <rect x='1.6' y='2.4' width='12.8' height='8.8' rx='1.1'></rect>
                  <path d='M5.4 14h5.2M8 11.2V14'></path>
                </svg>
              </button>
              <span class='sr-only' role='status' aria-live='polite' data-theme-status></span>
            </span>
            <a
              class='oe-header-repo'
              href={REPOSITORY_URL}
              target='_blank'
              rel='noopener noreferrer'
              aria-label={chrome.repositoryLabel}
            >
              <svg
                class='h-5 w-5 fill-current'
                viewBox='0 0 16 16'
                aria-hidden='true'
                focusable='false'
              >
                <path d='M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z' />
              </svg>
            </a>
            <open-search
              class='print:hidden!'
              locale={locale}
              trigger={searchChrome.triggerLabel}
              dialog={searchChrome.dialogLabel}
              input={searchChrome.inputLabel}
              placeholder={searchChrome.placeholder}
              results={searchChrome.resultsLabel}
              empty={searchChrome.emptyMessage}
              message={searchChrome.emptyMessage}
              clear={searchChrome.clearLabel}
              close={searchChrome.closeLabel}
              suggestion-label={searchChrome.suggestionsLabel}
              term1={searchChrome.suggestions[0]}
              term2={searchChrome.suggestions[1]}
              term3={searchChrome.suggestions[2]}
              docs-href={searchDocsHref}
              docs-label={searchChrome.docsLabel}
            ></open-search>
            <a
              class='inline-flex h-9 items-center justify-center rounded-full border-0 bg-transparent px-2 font-mono text-(length:--text-xs) tracking-[0.02em] text-foreground no-underline whitespace-nowrap transition-all duration-150 ease-[ease] hover:bg-primary/[5.44%] hover:text-primary focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[3px]'
              href={switchLocaleHref}
              data-locale-switch
            >
              <span class='oe-locale-full'>{switchLocaleLabel}</span>
              <span class='oe-locale-short'>
                <span class='sr-only'>{switchLocaleLabel}</span>
                <span aria-hidden='true'>{switchLocaleShort}</span>
              </span>
              <span class='sr-only'>{switchLocaleNote}</span>
            </a>
            <details class='oe-site-menu' data-pagefind-ignore>
              <summary
                class='oe-menu-trigger'
                aria-controls='oe-site-menu-panel'
                aria-label={chrome.menuLabel}
              >
                <svg
                  class='oe-menu-icon oe-menu-icon-open'
                  viewBox='0 0 16 16'
                  fill='none'
                  stroke='currentColor'
                  stroke-width='1.4'
                  stroke-linecap='round'
                  aria-hidden='true'
                  focusable='false'
                >
                  <path d='M2 4h12M2 8h12M2 12h12' />
                </svg>
                <svg
                  class='oe-menu-icon oe-menu-icon-close'
                  viewBox='0 0 16 16'
                  fill='none'
                  stroke='currentColor'
                  stroke-width='1.4'
                  stroke-linecap='round'
                  aria-hidden='true'
                  focusable='false'
                >
                  <path d='M3 3l10 10M13 3L3 13' />
                </svg>
              </summary>
              <div id='oe-site-menu-panel' class='oe-menu-panel'>
                <nav aria-label={chrome.mobileNavLabel}>
                  {headerNavItems.map((link) => (
                    <a
                      key={link.key}
                      class='oe-menu-row'
                      href={link.href}
                      aria-current={link.current}
                    >
                      {link.label}
                    </a>
                  ))}
                </nav>
                <div
                  class='oe-menu-appearance'
                  role='group'
                  aria-labelledby='oe-menu-appearance'
                  hidden
                >
                  <p class='flex flex-wrap items-baseline justify-between gap-x-3'>
                    <span id='oe-menu-appearance'>{chrome.menuAppearanceLabel}</span>
                    <span class='font-normal' data-menu-theme-mode></span>
                  </p>
                  <button class='oe-menu-row' type='button' data-menu-theme-toggle>
                    <svg
                      class='oe-menu-appearance-sun'
                      viewBox='0 0 16 16'
                      fill='none'
                      stroke='currentColor'
                      stroke-width='1.2'
                      stroke-linecap='round'
                      aria-hidden='true'
                      focusable='false'
                    >
                      <circle cx='8' cy='8' r='3'></circle>
                      <path d='M8 1v2m0 10v2M1 8h2m10 0h2M3.05 3.05l1.41 1.41m7.08 7.08 1.41 1.41m0-9.9-1.41 1.41m-7.08 7.08-1.41 1.41' />
                    </svg>
                    <svg
                      class='oe-menu-appearance-moon'
                      viewBox='0 0 16 16'
                      fill='none'
                      stroke='currentColor'
                      stroke-width='1.2'
                      stroke-linecap='round'
                      aria-hidden='true'
                      focusable='false'
                    >
                      <path d='M13.5 9.14A5.5 5.5 0 0 1 6.86 2.5 5.5 5.5 0 1 0 13.5 9.14Z' />
                    </svg>
                    {chrome.themeToggleLabel}
                  </button>
                  <button class='oe-menu-row' type='button' data-menu-theme-system>
                    <svg
                      viewBox='0 0 16 16'
                      fill='none'
                      stroke='currentColor'
                      stroke-width='1.2'
                      stroke-linecap='round'
                      stroke-linejoin='round'
                      aria-hidden='true'
                      focusable='false'
                    >
                      <rect x='1.6' y='2.4' width='12.8' height='8.8' rx='1.1'></rect>
                      <path d='M5.4 14h5.2M8 11.2V14' />
                    </svg>
                    {chrome.themeSystemLabel}
                  </button>
                </div>
              </div>
              <open-site-menu
                class='oe-site-menu-controller'
                open-label={chrome.menuOpen}
                close-label={chrome.menuClose}
              ></open-site-menu>
            </details>
          </div>
        </div>
      </header>
      <div class='oe-content-frame mx-auto flex w-full max-w-none flex-1'>
        <nav
          class='oe-docs-nav-desktop sticky top-(--nav-height) h-[calc(100vh-var(--nav-height))] w-[clamp(12.5rem,18vw,22rem)] shrink-0 overflow-y-auto border-r border-border py-8 [scrollbar-width:thin] hidden min-[901px]:block print:hidden!'
          aria-label={chrome.sidebarLabel}
          hidden={sidebarHidden}
          data-pagefind-ignore
        >
          {sidebar.map((row) => (
            <div key={row.key}>
              <span class='oe-docs-nav-heading' hidden={row.headingHidden}>
                {row.heading}
              </span>
              <a
                class='oe-docs-nav-link'
                href={row.href}
                aria-current={row.current}
                rel={row.rel}
                hidden={row.linkHidden}
              >
                {row.label}
              </a>
            </div>
          ))}
        </nav>
        <main class='isolate w-full min-w-0 flex-1' id='main-content' tabindex='-1'>
          {/* The docs navigation disclosure sits BEFORE the page content:
              below 901px the desktop sidebar is out of the accessibility
              tree, so this is the only section navigation a small-viewport
              reader gets. It used to render after <slot>, which put the whole
              article between the page title and its own navigation — a
              keyboard or screen-reader reader had to walk the document to
              reach it. The desktop sidebar (min-[901px]) is unaffected, and
              the disclosure keeps [hidden] for island pages without one. */}
          <details
            class='mx-4 mt-4 mb-4 block min-[901px]:mx-0 min-[901px]:mt-0 min-[901px]:mb-0 min-[901px]:hidden'
            hidden={sidebarHidden}
            data-pagefind-ignore
          >
            <summary class='cursor-pointer rounded-lg border border-border bg-(--surface-1) px-4 py-3 font-mono text-(length:--text-xs) font-extrabold tracking-[0.12em] text-foreground uppercase'>
              {chrome.sidebarToggle}
            </summary>
            <nav class='oe-docs-nav-mobile pt-3 print:hidden!' aria-label={chrome.sidebarLabel}>
              {sidebar.map((row) => (
                <div key={row.key}>
                  <span class='oe-docs-nav-heading' hidden={row.headingHidden}>
                    {row.heading}
                  </span>
                  <a
                    class='oe-docs-nav-link'
                    href={row.href}
                    aria-current={row.current}
                    rel={row.rel}
                    hidden={row.linkHidden}
                  >
                    {row.label}
                  </a>
                </div>
              ))}
            </nav>
          </details>
          <slot></slot>
        </main>
      </div>
      <footer class='border-t border-border bg-popover/58 print:hidden!' data-pagefind-ignore>
        <div class='mx-auto grid max-w-(--site-container-wide) grid-cols-2 gap-6 px-4 py-8 min-[901px]:gap-12 min-[901px]:px-8 min-[901px]:py-10'>
          <nav aria-label={docs.label}>
            <span class='mb-4 block text-(length:--font-size-button) font-semibold text-foreground'>
              {docs.label}
            </span>
            {footerDocsLinks.map((link) => (
              <a
                key={link.key}
                class='block py-1 text-(length:--font-size-body-sm) text-muted-foreground no-underline transition-[color] duration-150 ease-[ease] hover:text-foreground'
                href={link.href}
              >
                {link.label}
              </a>
            ))}
          </nav>
          <nav aria-label={project.label}>
            <span class='mb-4 block text-(length:--font-size-button) font-semibold text-foreground'>
              {project.label}
            </span>
            {footerProjectLinks.map((link) => (
              <a
                key={link.key}
                class='block py-1 text-(length:--font-size-body-sm) text-muted-foreground no-underline transition-[color] duration-150 ease-[ease] hover:text-foreground'
                href={link.href}
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>
        <div class='mx-auto flex max-w-(--site-container-wide) flex-wrap items-center justify-between gap-x-4 border-t border-border px-4 py-2 text-(length:--font-size-body-sm) text-muted-foreground min-[901px]:px-8'>
          <span>{chrome.footerCopyright}</span>
          <a
            class='inline-flex min-h-11 items-center text-inherit underline underline-offset-4 hover:text-foreground'
            href='https://github.com/open-element/openelement/blob/main/LICENSE'
          >
            {chrome.footerLicense}
          </a>
        </div>
      </footer>
    </div>
  );
}

export default Layout;
