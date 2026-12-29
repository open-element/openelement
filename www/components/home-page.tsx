import type { TrustedHtml } from '@openelement/element';
import { formatKb } from '../site-metrics-format.ts';

/**
 * The bilingual homepage on the openElement information architecture:
 * release chip, two-line display title, install command and
 * glossary; a real product window with the compiled hero island, the X-Ray
 * tabs and the real source; the evidence strip; "From source to browser"; the
 * two-lane Element/Lit showcase; proof links; and the closing band.
 *
 * Styling is Tailwind v4 + Basecoat: `.btn`, `.badge`, `.card`, `.kbd`
 * and `.tabs` carry the components, utilities carry layout and type,
 * and `oe-tokens.css` maps Basecoat's semantic variables onto the old palette.
 * Every interactive piece is a real site island (`oe-hero-island`,
 * `oe-xray-tabs`, `oe-quote-lane`, `oe-lit-quote`); no Basecoat JavaScript is
 * loaded.
 */
export interface HomePageProps {
  lang: string;
  headerHtml: TrustedHtml;
  footerHtml: TrustedHtml;
  pages: number;
  homepageJsRaw: number;
  homepageJsGzip: number;
  initialJsRaw: number;
  initialJsGzip: number;
  heroChunkRaw: number;
  heroChunkGzip: number;
  heroHostHtml: string;
  heroDsdHtml: string;
  islandJsHtml: TrustedHtml;
  laneCostHtml: TrustedHtml;
  snapshotHtml: TrustedHtml;
  litHtml: TrustedHtml;
  interopCode: string;
  heroSource: string;
  heroSourceLines: number;
  examples: readonly {
    readonly name: string;
    readonly title: string;
    readonly note: string;
    readonly href: string;
    readonly github: string;
    readonly detailsLabel: string;
  }[];
}

export default function HomePage(props: HomePageProps) {
  const zh = props.lang === 'zh';
  const homepageJsLabel = formatKb(props.homepageJsRaw);
  const homepageJsGzipLabel = formatKb(props.homepageJsGzip);
  const heroChunkLabel = formatKb(props.heroChunkRaw);
  const heroChunkGzipLabel = formatKb(props.heroChunkGzip);
  const evidenceJsNote = zh
    ? `脚本 + modulepreload + 首屏岛 chunk · gzip -9 后 ${homepageJsGzipLabel}`
    : `scripts + module preloads + eager island chunks · ${homepageJsGzipLabel} gzip -9`;
  const evidenceHeroNote = zh
    ? `gzip -9 后 ${heroChunkGzipLabel} · 首屏加载时获取`
    : `${heroChunkGzipLabel} gzip -9 · fetched on initial load`;
  const startHref = zh ? '/zh/start/getting-started/' : '/start/getting-started/';
  const docsHref = zh ? '/zh/core/components/' : '/core/components/';
  const examplesHref = zh ? '/zh/examples/' : '/examples/';
  const formsHref = zh ? '/zh/guides/forms/' : '/guides/forms/';
  const routingHref = zh ? '/zh/core/routing/' : '/core/routing/';
  const releaseHref = zh ? '/zh/changelog/' : '/changelog/';
  const glossIslandHref = zh ? '/zh/core/components/' : '/core/components/';
  const glossDsdHref = zh
    ? '/zh/guides/styling/#dsdssr-与表单边界'
    : '/guides/styling/#dsd-ssr-and-form-boundaries';
  const glossHydrationHref = zh ? '/zh/core/components/' : '/core/components/';
  return (
    <div class='oe-shell flex min-h-dvh flex-col bg-background text-foreground'>
      <a class='skip-link' href='#main-content'>
        {zh ? '跳到正文' : 'Skip to content'}
      </a>
      <div class='contents' innerHTML={props.headerHtml} trustedHtml />
      <main id='main-content' class='flex-1' tabindex='-1'>
        <section class='oe-hero pt-5' aria-labelledby='hero-title'>
          <div class='oe-hero-grid mx-auto grid w-[min(78rem,calc(100%-2*var(--site-gutter)))] grid-cols-1 items-start gap-x-[clamp(2rem,5vw,4.5rem)] gap-y-8 pb-9 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]'>
            <div class='oe-hero-intro min-w-0 lg:col-start-1 lg:row-start-1'>
              <a
                class='oe-release badge h-[34px] gap-2 rounded-lg border-border px-3 text-[13px] font-medium text-foreground no-underline hover:bg-muted'
                data-variant='outline'
                href={releaseHref}
              >
                <span class='size-1.5 rounded-full bg-foreground' aria-hidden='true' />
                <span>{zh ? '开源 · MIT' : 'Open source · MIT'}</span>
                <span class='oe-release-version font-mono text-xs font-normal text-muted-foreground'>
                  v1.0.0-beta.3
                </span>
                <span class='text-muted-foreground' aria-hidden='true'>
                  →
                </span>
              </a>
              <h1
                class={
                  props.lang === 'zh'
                    ? 'oe-hero-title mt-3 text-[clamp(2.75rem,5.4vw,4.5rem)] leading-[1.2] font-[560] tracking-[-0.01em] max-lg:text-[clamp(2.5rem,9.5vw,3.25rem)]'
                    : 'oe-hero-title mt-3 text-[clamp(3.25rem,6.1vw,4.75rem)] leading-[0.98] font-[560] tracking-[-0.02em] max-lg:text-[clamp(2.8rem,11vw,3.5rem)]'
                }
                id='hero-title'
              >
                <span class='block'>{zh ? '用浏览器原生能力' : 'Build with'}</span>
                <span class='oe-hero-accent block text-[var(--site-accent-muted)]'>
                  {zh ? '构建应用。' : 'the browser.'}
                </span>
              </h1>
              <p class='oe-hero-desc mt-4 max-w-[33rem] text-[1.125rem] leading-[1.5]'>
                {zh
                  ? '写普通 TSX：页面默认是零 JavaScript 的完整静态 HTML，交互部分编译成原生 Custom Elements；原生表单、Action、CSRF 与 WinterCG 路由撑起全栈，组件可跨框架移植。'
                  : 'Write ordinary TSX: pages ship as complete static HTML with zero JavaScript by default, interactive parts become native Custom Elements, and native forms, actions, CSRF and WinterCG routes cover the full stack — portable across frameworks.'}
              </p>
              <div class='oe-hero-actions mt-6 flex flex-wrap items-center gap-3'>
                <a
                  class='oe-button btn h-11 gap-2 rounded-lg px-4 text-[15px] font-semibold'
                  data-variant='primary'
                  data-size='lg'
                  href={startHref}
                >
                  {zh ? '开始构建' : 'Start building'}
                  <span aria-hidden='true'>→</span>
                </a>
                <a
                  class='oe-button oe-button-ghost btn h-11 rounded-lg px-4 text-[15px] font-semibold'
                  data-variant='outline'
                  data-size='lg'
                  href={examplesHref}
                >
                  {zh ? '看真实示例' : 'See real examples'}
                </a>
              </div>
              <a
                class='oe-demo-jump mt-4 inline-block text-sm text-foreground underline underline-offset-4 hover:decoration-2'
                href='#home-live-demo'
              >
                {zh ? '试用实时报价' : 'Try the live quote'}
              </a>
              <div
                class='oe-command mt-4 flex min-h-12 items-center gap-2 rounded-xl border border-border px-3 font-mono text-[13px]'
                role='group'
                aria-label={zh ? '安装命令' : 'Install command'}
                aria-describedby='home-install-requirements'
              >
                <span class='text-muted-foreground select-none' aria-hidden='true'>
                  $
                </span>
                <code
                  id='home-install-command'
                  class='flex-1 overflow-x-auto whitespace-nowrap'
                  tabindex='0'
                >
                  npm create @openelement my-app
                </code>
                <button
                  type='button'
                  class='oe-copy btn h-8 rounded-lg px-2.5 font-medium'
                  data-variant='outline'
                  data-size='sm'
                  data-copy-target='home-install-command'
                  data-copy-label={zh ? '复制' : 'Copy'}
                  data-copied-label={zh ? '已复制' : 'Copied'}
                >
                  {zh ? '复制' : 'Copy'}
                </button>
              </div>
              <p
                id='home-install-requirements'
                class='oe-command-note mt-2.5 text-sm leading-relaxed text-muted-foreground'
              >
                {zh ? '需要 Node.js 22.12+。' : 'Requires Node.js 22.12+.'}{' '}
                <a
                  class='text-foreground underline underline-offset-4 hover:decoration-2'
                  href={startHref}
                >
                  {zh ? '环境配置指南' : 'Setup guide'}
                </a>
              </p>
            </div>

            <figure
              class='oe-window card min-w-0 gap-0 overflow-hidden rounded-lg border border-border bg-card py-0 shadow-none ring-0 lg:col-start-2 lg:row-span-2 lg:row-start-1'
              id='home-live-demo'
            >
              <figcaption class='oe-window-head flex items-baseline justify-between gap-4 px-5 pt-4 pb-1.5 font-mono text-xs'>
                <span class='oe-window-file font-medium text-foreground'>oe-hero-island.tsx</span>
                <span class='oe-window-stamp text-xs text-muted-foreground'>
                  {zh ? '构建使用的源码' : 'Source used in this build'}
                </span>
              </figcaption>
              <div class='oe-window-body px-5 pb-4'>
                <div class='oe-demo'>
                  <div class='oe-demo-head mb-1.5 flex flex-wrap items-baseline justify-between gap-2 font-mono text-xs'>
                    <span class='oe-demo-label text-foreground'>
                      <span class='oe-demo-index text-muted-foreground'>01</span> HTML ·{' '}
                      {zh ? '服务端输出' : 'server output'}
                    </span>
                    <span class='oe-demo-state inline-flex items-center gap-1.5 text-xs text-muted-foreground'>
                      <span
                        class='oe-demo-dot size-1.5 rounded-full bg-foreground'
                        aria-hidden='true'
                      />
                      {zh ? '由服务端渲染' : 'Rendered on the server'}
                    </span>
                  </div>
                  <div class='oe-demo-region ml-1.5 border-l border-border pl-4'>
                    <span class='oe-region-label mb-1.5 block font-mono text-xs text-muted-foreground'>
                      <span class='oe-demo-index'>02</span> DSD · #shadow-root
                    </span>
                    <oe-hero-island price='24' lang={props.lang}></oe-hero-island>
                  </div>
                </div>
                <div class='oe-window-rule my-3 h-px bg-border' />
                <oe-xray-tabs lang={props.lang}>
                  <div class='xray-root grid min-w-0 gap-3'>
                    <div class='xray-toolbar flex items-center justify-between gap-3'>
                      <span class='oe-panel-label inline-flex items-center gap-2 font-mono text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase'>
                        <span
                          class='oe-live-dot size-1.5 rounded-full bg-foreground'
                          aria-hidden='true'
                        />
                        {zh ? '渲染剖面' : 'Rendering X-Ray'}
                      </span>
                      <button
                        type='button'
                        class='btn xray-snapshot-toggle h-8 rounded-lg px-2.5 text-xs'
                        data-variant='outline'
                        data-size='sm'
                        data-xray-toggle
                        aria-pressed='false'
                      >
                        {zh ? 'No-JS 快照' : 'No-JS Snapshot'}
                      </button>
                    </div>
                    <div class='tabs xray-tabs min-w-0' data-variant='line'>
                      <div
                        role='tablist'
                        aria-orientation='horizontal'
                        aria-label={zh ? '渲染层视图' : 'Rendering layers'}
                        data-variant='line'
                        class='xray-tablist flex h-auto w-full min-w-0 justify-start gap-0 overflow-x-auto rounded-none border-b border-border bg-transparent p-0'
                      >
                        <button
                          type='button'
                          role='tab'
                          id='xray-tab-ssr'
                          data-xray-tab='ssr'
                          aria-controls='xray-panel-ssr'
                          aria-selected='true'
                          tabindex='0'
                          class='after:bottom-0! inline-flex min-h-11 flex-none items-center gap-1 rounded-none border-0 px-2.5 py-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground aria-selected:font-semibold aria-selected:text-foreground'
                        >
                          01 SSR HTML{' '}
                          <span class='oe-tab-reading text-xs font-normal tracking-[0.06em] text-muted-foreground uppercase'>
                            {zh ? '服务端输出' : 'server output'}
                          </span>
                        </button>
                        <button
                          type='button'
                          role='tab'
                          id='xray-tab-dsd'
                          data-xray-tab='dsd'
                          aria-controls='xray-panel-dsd'
                          aria-selected='false'
                          tabindex='-1'
                          class='after:bottom-0! inline-flex min-h-11 flex-none items-center gap-1 rounded-none border-0 px-2.5 py-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground aria-selected:font-semibold aria-selected:text-foreground'
                        >
                          {'02 DSD <template>'}{' '}
                          <span class='oe-tab-reading text-xs font-normal tracking-[0.06em] text-muted-foreground uppercase'>
                            {zh ? '影子树' : 'shadow root'}
                          </span>
                        </button>
                        <button
                          type='button'
                          role='tab'
                          id='xray-tab-js'
                          data-xray-tab='js'
                          aria-controls='xray-panel-js'
                          aria-selected='false'
                          tabindex='-1'
                          class='after:bottom-0! inline-flex min-h-11 flex-none items-center gap-1 rounded-none border-0 px-2.5 py-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground aria-selected:font-semibold aria-selected:text-foreground'
                        >
                          03 Island JS{' '}
                          <span class='oe-tab-reading text-xs font-normal tracking-[0.06em] text-muted-foreground uppercase'>
                            chunk
                          </span>
                        </button>
                      </div>
                      <div
                        role='tabpanel'
                        id='xray-panel-ssr'
                        class='xray-panel min-w-0 pt-1'
                        data-xray-panel='ssr'
                        aria-labelledby='xray-tab-ssr'
                      >
                        <p class='oe-xray-note mb-2 text-xs leading-relaxed text-muted-foreground'>
                          {zh
                            ? 'SSR 真实输出的宿主标签（与页面 DOM 逐字一致）。'
                            : 'The real host tag emitted by SSR (verbatim from this page’s DOM).'}
                        </p>
                        <pre
                          class='oe-code max-h-64 overflow-auto rounded-lg border border-border bg-[var(--site-code)] p-3 font-mono text-xs leading-relaxed whitespace-pre text-[var(--site-code-foreground)]'
                          tabindex='0'
                          role='region'
                          aria-label={zh ? 'SSR 宿主标签' : 'SSR host markup'}
                        >
                          <code>{props.heroHostHtml}</code>
                        </pre>
                      </div>
                      <div
                        role='tabpanel'
                        id='xray-panel-dsd'
                        class='xray-panel min-w-0 pt-1'
                        data-xray-panel='dsd'
                        aria-labelledby='xray-tab-dsd'
                        hidden
                      >
                        <p class='oe-xray-note mb-2 text-xs leading-relaxed text-muted-foreground'>
                          {zh
                            ? '真实 DSD 模板与极薄结构 CSS，由构建内联进文档。'
                            : 'The real DSD template and its thin structural CSS, inlined into the document by the build.'}
                        </p>
                        <pre
                          class='oe-code max-h-64 overflow-auto rounded-lg border border-border bg-[var(--site-code)] p-3 font-mono text-xs leading-relaxed whitespace-pre text-[var(--site-code-foreground)]'
                          tabindex='0'
                          data-hero-dsd
                          role='region'
                          aria-label={zh ? 'DSD 模板与内联样式' : 'DSD template and inline styles'}
                        >
                          <code>{props.heroDsdHtml}</code>
                        </pre>
                      </div>
                      <div
                        role='tabpanel'
                        id='xray-panel-js'
                        class='xray-panel min-w-0 pt-1'
                        data-xray-panel='js'
                        aria-labelledby='xray-tab-js'
                        hidden
                      >
                        <div class='min-w-0' innerHTML={props.islandJsHtml} trustedHtml />
                      </div>
                    </div>
                    <div class='xray-snapshot grid min-w-0 gap-3'>
                      <div innerHTML={props.snapshotHtml} trustedHtml />
                    </div>
                  </div>
                </oe-xray-tabs>
                <div class='oe-window-rule my-3 h-px bg-border' />
                <div class='oe-source min-w-0'>
                  <div class='oe-source-head mb-2 flex items-center justify-between gap-3'>
                    <span
                      class='oe-source-label font-mono text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase'
                      id='hero-source-label'
                    >
                      {zh ? '组件主体' : 'Component body'}
                    </span>
                    <button
                      type='button'
                      class='oe-copy oe-copy-outline btn h-8 rounded-lg px-2.5 font-medium'
                      data-variant='outline'
                      data-size='sm'
                      data-copy-target='hero-source-code'
                      data-copy-label={zh ? '复制源码' : 'Copy source'}
                      data-copied-label={zh ? '已复制' : 'Copied'}
                    >
                      {zh ? '复制源码' : 'Copy source'}
                    </button>
                  </div>
                  <div class='oe-source-view' id='hero-source-view'>
                    <pre
                      class='oe-code oe-source-code max-h-28 overflow-auto rounded-lg border border-border bg-[var(--site-code)] p-3 font-mono text-xs leading-relaxed whitespace-pre text-[var(--site-code-foreground)]'
                      id='hero-source-code'
                      tabindex='0'
                      role='region'
                      aria-labelledby='hero-source-label'
                    >
                      <code>{props.heroSource}</code>
                    </pre>
                  </div>
                  <div class='oe-source-foot mt-2 flex justify-end'>
                    <button
                      type='button'
                      class='oe-source-toggle btn h-8 rounded-lg px-2.5 font-mono text-xs font-normal'
                      data-variant='outline'
                      data-size='sm'
                      data-source-toggle='hero-source-view'
                      data-view-label={zh ? '查看源码' : 'View source'}
                      data-hide-label={zh ? '收起源码' : 'Hide source'}
                    >
                      {zh ? '查看源码' : 'View source'} · {props.heroSourceLines}{' '}
                      {zh ? '行' : 'lines'}
                    </button>
                  </div>
                </div>
              </div>
            </figure>

            <dl class='oe-gloss mt-5 grid grid-cols-1 gap-x-3 gap-y-2 text-[13px] leading-normal lg:col-start-1 lg:row-start-2 lg:mt-0 lg:grid-cols-[9.75rem_minmax(0,1fr)]'>
              <dt>
                <a
                  class='text-foreground underline underline-offset-4 hover:decoration-2'
                  href={glossIslandHref}
                >
                  {zh ? '交互岛（island）' : 'Island'}
                </a>
              </dt>
              <dd class='m-0 text-muted-foreground'>
                {zh
                  ? '一个自行水合的交互组件；页面其余部分已经可读，不必等它。'
                  : 'one interactive component that hydrates on its own after the page is already readable.'}
              </dd>
              <dt class='max-sm:mt-1'>
                <a
                  class='text-foreground underline underline-offset-4 hover:decoration-2'
                  href={glossDsdHref}
                >
                  {zh ? '声明式 Shadow DOM（DSD）' : 'Declarative Shadow DOM'}
                </a>
              </dt>
              <dd class='m-0 text-muted-foreground'>
                {zh
                  ? '浏览器能在脚本加载前直接从 HTML 渲染影子树。'
                  : 'lets the browser render a shadow root from HTML before JavaScript loads.'}
              </dd>
              <dt class='max-sm:mt-1'>
                <a
                  class='text-foreground underline underline-offset-4 hover:decoration-2'
                  href={glossHydrationHref}
                >
                  {zh ? '水合' : 'Hydration'}
                </a>
              </dt>
              <dd class='m-0 text-muted-foreground'>
                {zh
                  ? '浏览器把交互逻辑绑定到服务端已经渲染好的 HTML 上。'
                  : 'makes an island’s existing HTML interactive.'}
              </dd>
            </dl>
          </div>
        </section>

        <section class='oe-evidence border-y border-border' aria-labelledby='home-evidence-title'>
          <div class='mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]'>
            <h2 class='sr-only' id='home-evidence-title'>
              {zh ? '证据' : 'Evidence'}
            </h2>
            <div
              class='oe-evidence-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 lg:px-8'
              data-home-metrics
              data-pages={props.pages}
              data-js-bytes={props.homepageJsRaw}
              data-js-gzip={props.homepageJsGzip}
              data-initial-js-bytes={props.initialJsRaw}
              data-initial-js-gzip={props.initialJsGzip}
              data-hero-chunk-bytes={props.heroChunkRaw}
              data-hero-chunk-gzip={props.heroChunkGzip}
            >
              <div class='oe-evidence-cell card gap-0 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:border-b-0 sm:border-l sm:px-6 sm:first:border-l-0 sm:first:pl-0'>
                <span class='oe-evidence-value block font-mono text-[clamp(1.5rem,2.2vw,2rem)] leading-[1.1] font-normal tracking-[-0.02em] tabular-nums'>
                  0 B
                </span>
                <span class='oe-evidence-label mt-2 block text-sm leading-snug font-medium'>
                  {zh
                    ? '首屏绘制前所需的框架 JavaScript'
                    : 'framework JavaScript required for first paint'}
                </span>
                <span class='oe-evidence-note mt-1.5 block text-xs leading-normal text-muted-foreground'>
                  {zh
                    ? '禁用 JavaScript，页面依然完整呈现。'
                    : 'The HTML renders completely with JavaScript disabled.'}
                </span>
              </div>
              <div class='oe-evidence-cell card gap-0 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:border-b-0 sm:border-l sm:px-6'>
                <span class='oe-evidence-value block font-mono text-[clamp(1.5rem,2.2vw,2rem)] leading-[1.1] font-normal tracking-[-0.02em] tabular-nums'>
                  {homepageJsLabel}
                </span>
                <span class='oe-evidence-label mt-2 block text-sm leading-snug font-medium'>
                  {zh ? '首页加载时下载的 JavaScript' : 'homepage JavaScript on load'}
                </span>
                <span class='oe-evidence-note mt-1.5 block text-xs leading-normal text-muted-foreground'>
                  {evidenceJsNote}
                </span>
              </div>
              <div class='oe-evidence-cell card gap-0 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:border-b-0 sm:border-l sm:px-6'>
                <span class='oe-evidence-value block font-mono text-[clamp(1.5rem,2.2vw,2rem)] leading-[1.1] font-normal tracking-[-0.02em] tabular-nums'>
                  {heroChunkLabel}
                </span>
                <span class='oe-evidence-label mt-2 block text-sm leading-snug font-medium'>
                  {zh ? '首屏交互岛 chunk' : 'hero island chunk'}
                </span>
                <span class='oe-evidence-note mt-1.5 block text-xs leading-normal text-muted-foreground'>
                  {evidenceHeroNote}
                </span>
              </div>
              <a
                class='oe-evidence-cell oe-evidence-link card group gap-0 rounded-none border-0 border-border bg-transparent px-0 py-6 ring-0 sm:border-l sm:px-6'
                href={examplesHref}
              >
                <span class='oe-evidence-value block font-mono text-[clamp(1.5rem,2.2vw,2rem)] leading-[1.1] font-normal tracking-[-0.02em]'>
                  <span class='oe-evidence-link-label flex items-center justify-between gap-4 text-base font-semibold tracking-[-0.01em]'>
                    {zh ? '真实示例' : 'Real examples'}
                    <span
                      class='oe-evidence-arrow inline-block transition-transform group-hover:translate-x-0.5'
                      aria-hidden='true'
                    >
                      →
                    </span>
                  </span>
                </span>
                <span class='oe-evidence-note mt-1.5 block text-xs leading-normal text-muted-foreground'>
                  {zh
                    ? '订单、边缘部署、独立 Vite 与 Lit 互操作。'
                    : 'Orders, edge deployment, standalone Vite and Lit interop.'}
                </span>
              </a>
            </div>
          </div>
        </section>

        <section
          class='oe-features border-b border-border py-12 md:py-16'
          id='element'
          aria-labelledby='features-title'
        >
          <div class='mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]'>
            <h2
              class='text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.1] font-[560] tracking-[-0.02em]'
              id='features-title'
            >
              {zh ? '从源码到浏览器' : 'From source to browser'}
            </h2>
            <p class='mt-3.5 max-w-[42rem] text-base leading-relaxed text-muted-foreground'>
              {zh
                ? '用 TSX 编写组件，并决定它们何时接管交互。'
                : 'Write components in TSX and control when they come to life.'}
            </p>
            <ol
              class='oe-steps mt-10 grid grid-cols-1 border-y border-border md:grid-cols-3'
              role='list'
            >
              <li class='border-t border-border py-7 md:border-t-0 md:border-l md:px-8 md:first:border-l-0 md:first:pl-0'>
                <p class='oe-step-label mb-3 font-mono text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase'>
                  {zh ? '编写' : 'Author'}
                </p>
                <h3 class='mb-2.5 text-xl leading-[1.25] font-[560] tracking-[-0.01em]'>
                  {zh ? '原生 Web Components' : 'Native Web Components'}
                </h3>
                <p class='mb-5 text-[15px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '把组件定义为 Custom Element，用 TSX 组合，用 signals 管理局部状态。'
                    : 'Define components as Custom Elements. Compose them in TSX and use signals for local state.'}
                </p>
                <a
                  class='oe-text-link inline-flex items-center gap-1.5 text-sm font-semibold text-foreground underline underline-offset-4 hover:decoration-2'
                  href={docsHref}
                >
                  {zh ? '了解组件模型' : 'Explore the architecture'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li class='border-t border-border py-7 md:border-t-0 md:border-l md:px-8'>
                <p class='oe-step-label mb-3 font-mono text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase'>
                  {zh ? '渲染' : 'Render'}
                </p>
                <h3 class='mb-2.5 text-xl leading-[1.25] font-[560] tracking-[-0.01em]'>
                  {zh ? '首屏即 HTML' : 'HTML on first paint'}
                </h3>
                <p class='mb-5 text-[15px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '在构建时预渲染页面，或按请求渲染；影子树以声明式 Shadow DOM 抵达浏览器。'
                    : 'Pre-render pages at build time or render on request. Shadow roots arrive as Declarative Shadow DOM.'}
                </p>
                <a
                  class='oe-text-link inline-flex items-center gap-1.5 text-sm font-semibold text-foreground underline underline-offset-4 hover:decoration-2'
                  href={zh ? '/zh/guides/styling/' : '/guides/styling/'}
                >
                  {zh ? '了解 DSD 渲染' : 'See how rendering works'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li class='border-t border-border py-7 md:border-t-0 md:border-l md:px-8'>
                <p class='oe-step-label mb-3 font-mono text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase'>
                  {zh ? '激活' : 'Activate'}
                </p>
                <h3 class='mb-2.5 text-xl leading-[1.25] font-[560] tracking-[-0.01em]'>
                  {zh ? '只在需要处加载 JavaScript' : 'JavaScript where it matters'}
                </h3>
                <p class='mb-5 text-[15px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '为每个交互岛选择水合时机：加载时、浏览器空闲时，或滚动进入视口时。'
                    : 'Choose when each interactive island hydrates: on load, when the browser is idle, or when it scrolls into view.'}
                </p>
                <a
                  class='oe-text-link inline-flex items-center gap-1.5 text-sm font-semibold text-foreground underline underline-offset-4 hover:decoration-2'
                  href={glossHydrationHref}
                >
                  {zh ? '了解交互岛' : 'Learn about islands'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
            </ol>
          </div>
        </section>

        <section
          class='oe-lanes-section border-b border-border py-12 md:py-16'
          id='lanes'
          aria-labelledby='lanes-title'
        >
          <div class='mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]'>
            <h2
              class='text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.1] font-[560] tracking-[-0.02em]'
              id='lanes-title'
            >
              {zh ? '两条轨道，同一份 DOM。' : 'Two lanes, one DOM.'}
            </h2>
            <p class='mt-3.5 max-w-[42rem] text-base leading-relaxed text-muted-foreground'>
              {zh
                ? '左轨是编译出的原生元素，右轨是 Lit 生态里的既有组件。两者共享 :root 设计 token 和一个原生 CustomEvent；没有框架桥接，也没有胶水运行时。'
                : 'The left lane is a compiled native element; the right lane is an existing Lit ecosystem component. They share :root design tokens and one native CustomEvent — no framework bridge, no glue runtime.'}
            </p>
            <div class='oe-lanes mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2'>
              <oe-quote-lane price='24' lang={props.lang}></oe-quote-lane>
              <div class='contents' innerHTML={props.litHtml} trustedHtml />
            </div>
            <div class='oe-proof-grid mt-8 grid grid-cols-1 gap-8 border-t border-border pt-6 md:grid-cols-3'>
              <article class='oe-proof card gap-1 rounded-none border-0 border-t-0 bg-transparent px-0 py-0 ring-0'>
                <h3 class='text-[15px] font-semibold'>{zh ? '主题同步' : 'Theme Sync'}</h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '用页头的主题开关切换亮/暗：两条轨道都只读 :root 上的同一组 Basecoat 语义变量，没有任何同步代码。'
                    : 'Flip the header theme switch: both lanes read the same Basecoat semantic variables on :root. No sync code at all.'}
                </p>
                <p class='oe-optin-note text-xs leading-relaxed text-muted-foreground italic'>
                  {zh
                    ? '亮暗切换对两轨同时生效，包括 DSD 与 Lit 的 Shadow DOM。'
                    : 'Light/dark reaches both lanes, inside DSD and the Lit shadow root alike.'}
                </p>
                <button
                  type='button'
                  class='btn mt-1 h-11 w-fit rounded-lg px-3 text-xs font-medium'
                  data-variant='outline'
                  data-size='sm'
                  data-theme-demo
                >
                  {zh ? '切换本页主题' : 'Toggle this page’s theme'}
                </button>
              </article>
              <details class='oe-proof group'>
                <summary class='cursor-pointer text-sm font-semibold text-foreground'>
                  {zh ? '原生互操作 · 查看 ≤10 行事件代码' : 'Native Interop · see the ≤10 lines'}
                </summary>
                <p class='mt-2 text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '两轨之间只有标准 CustomEvent（冒泡 + composed）。不需要共享 store 或适配层。'
                    : 'Between the lanes there is only a standard CustomEvent (bubbling + composed). No shared store or adapter layer.'}
                </p>
                <pre
                  class='oe-code mt-2 overflow-auto rounded-lg border border-border bg-[var(--site-code)] p-3 font-mono text-xs leading-relaxed whitespace-pre text-[var(--site-code-foreground)]'
                  tabindex='0'
                  role='region'
                  aria-label={zh ? '原生事件互操作示例' : 'Native event interop snippet'}
                >
                  <code>{props.interopCode}</code>
                </pre>
              </details>
              <article class='oe-proof card gap-1 rounded-none border-0 border-t-0 bg-transparent px-0 py-0 ring-0'>
                <h3 class='text-[15px] font-semibold'>
                  {zh ? '真实成本对比' : 'Real Cost Comparison'}
                </h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '同一次构建实测的按需 chunk 闭包（原始与 gzip -9 字节），不是示意数字。'
                    : 'Measured on-demand chunk closures from this same build (raw and gzip -9 bytes), not illustrative numbers.'}
                </p>
                <div innerHTML={props.laneCostHtml} trustedHtml />
              </article>
            </div>
          </div>
        </section>

        <section
          class='oe-why-section border-b border-border py-12 md:py-16'
          id='why'
          aria-labelledby='why-title'
        >
          <div class='mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]'>
            <h2
              class='text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.1] font-[560] tracking-[-0.02em]'
              id='why-title'
            >
              {zh ? '为什么是 openElement' : 'Why openElement'}
            </h2>
            <p class='mt-3.5 max-w-[42rem] text-base leading-relaxed text-muted-foreground'>
              {zh
                ? '把静态页、交互岛与全栈路由收进同一套普通 TSX，只把真正需要交互的 JavaScript 送到浏览器。'
                : 'Static pages, interactive islands and full-stack routing in one ordinary TSX model — and only the JavaScript that interaction actually needs reaches the browser.'}
            </p>
            <div class='oe-bento mt-10 grid grid-cols-1 border-y border-border sm:grid-cols-2 lg:grid-cols-4'>
              <article class='oe-bento-item card gap-1 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:odd:border-b sm:odd:border-r sm:odd:pr-6 lg:border-b-0 lg:border-l lg:px-6 lg:first:border-l-0 lg:first:pl-0'>
                <h3 class='text-base leading-snug font-semibold'>
                  {zh ? '默认零 JS 静态页' : 'Zero-JS static pages by default'}
                </h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '普通 TSX 页面在构建时或请求时输出完整 HTML。禁用 JavaScript，内容、链接和导航依然完整可用。'
                    : 'Ordinary TSX pages render to complete HTML at build time or on request. With JavaScript disabled, content, links and navigation still work.'}
                </p>
                <p class='oe-bento-links text-xs leading-relaxed break-words'>
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={docsHref}
                  >
                    {zh ? '组件模型' : 'Component model'}
                  </a>{' '}
                  ·{' '}
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={startHref}
                  >
                    {zh ? '快速开始' : 'Getting started'}
                  </a>
                </p>
              </article>
              <article class='oe-bento-item card gap-1 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:odd:border-r sm:odd:pr-6 lg:border-b-0 lg:border-l lg:px-6'>
                <h3 class='text-base leading-snug font-semibold'>
                  {zh ? '原生 Custom Elements 岛' : 'Native Custom Elements islands'}
                </h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '交互组件编译为标准标签，支持声明式 Shadow DOM、signals 与按需水合，也能与 Lit 组件直接互操作。'
                    : 'Interactive components compile to standard tags with Declarative Shadow DOM, signals and on-demand hydration — and interoperate directly with Lit.'}
                </p>
                <p class='oe-bento-links text-xs leading-relaxed break-words'>
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={docsHref}
                  >
                    {zh ? '组件文档' : 'Components'}
                  </a>{' '}
                  ·{' '}
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={zh ? '/zh/guides/styling/' : '/guides/styling/'}
                  >
                    {zh ? '样式与 DSD' : 'Styling and DSD'}
                  </a>
                </p>
              </article>
              <article class='oe-bento-item card gap-1 rounded-none border-0 border-b border-border bg-transparent px-0 py-6 ring-0 sm:odd:border-r sm:odd:pr-6 lg:border-b-0 lg:border-l lg:px-6'>
                <h3 class='text-base leading-snug font-semibold'>
                  {zh ? 'HTML 优先的全栈路由' : 'HTML-first full-stack routing'}
                </h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? '原生表单无 JS 可提交；Form、Action、校验与 CSRF 渐进增强，loader、API 路由和 WinterCG 处理器部署到任意平台。'
                    : 'Native forms submit without JavaScript; Form, actions, validation and CSRF enhance them, while loaders, API routes and WinterCG handlers deploy anywhere.'}
                </p>
                <p class='oe-bento-links text-xs leading-relaxed break-words'>
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={formsHref}
                  >
                    {zh ? '表单与 Action' : 'Forms and actions'}
                  </a>{' '}
                  ·{' '}
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={routingHref}
                  >
                    {zh ? '路由与数据' : 'Routing and data'}
                  </a>
                </p>
              </article>
              <article class='oe-bento-item card gap-1 rounded-none border-0 bg-transparent px-0 py-6 ring-0 lg:border-l lg:px-6'>
                <h3 class='text-base leading-snug font-semibold'>
                  {zh ? '跨框架可移植' : 'Portable across frameworks'}
                </h3>
                <p class='text-[13px] leading-relaxed text-muted-foreground'>
                  {zh
                    ? 'Custom Element 可以独立放进 Vite 页面，也可以留在 Router 应用里，或与 Lit 及其他 Web Components 库混用。'
                    : 'A Custom Element can live standalone in a Vite page, inside a Router app, or alongside Lit and other web-component libraries.'}
                </p>
                <p class='oe-bento-links text-xs leading-relaxed break-words'>
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href={examplesHref}
                  >
                    {zh ? '示例展示' : 'Examples showcase'}
                  </a>{' '}
                  ·{' '}
                  <a
                    class='oe-bento-link text-foreground underline underline-offset-4 hover:decoration-2'
                    href='https://github.com/open-element/openelement/tree/main/examples'
                  >
                    examples/
                  </a>
                </p>
              </article>
            </div>
          </div>
        </section>

        <section
          class='oe-examples border-b border-border py-12 md:py-16'
          id='examples'
          aria-labelledby='examples-title'
        >
          <div class='mx-auto w-[min(78rem,calc(100%-2*var(--site-gutter)))]'>
            <div class='flex flex-wrap items-end justify-between gap-4'>
              <div>
                <h2
                  class='text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.1] font-[560] tracking-[-0.02em]'
                  id='examples-title'
                >
                  {zh ? '真实示例，本地可跑' : 'Real examples, runnable locally'}
                </h2>
                <p class='mt-3.5 max-w-[42rem] text-base leading-relaxed text-muted-foreground'>
                  {zh
                    ? '从原生表单与交互岛，到 Cloudflare Workers 与 CloudBase 部署，再到独立 Vite 与 Lit 互操作。'
                    : 'From native forms and islands to Cloudflare Workers and CloudBase deployments, standalone Vite and Lit interop.'}
                </p>
              </div>
              <a
                class='oe-text-link inline-flex items-center gap-1.5 text-sm font-semibold text-foreground underline underline-offset-4 hover:decoration-2'
                href={examplesHref}
              >
                {zh ? '查看全部示例' : 'Browse all examples'}
                <span aria-hidden='true'>→</span>
              </a>
            </div>
            <div class='oe-example-grid mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'>
              {props.examples.map((example) => (
                <article
                  key={example.name}
                  class='oe-example card gap-1.5 rounded-xl border border-border bg-card p-5 ring-0'
                >
                  <p class='m-0 font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase'>
                    {example.name}
                  </p>
                  <h3 class='m-0 text-base leading-snug font-semibold'>{example.title}</h3>
                  <p class='m-0 text-[13px] leading-relaxed text-muted-foreground'>
                    {example.note}
                  </p>
                  <p class='m-0 text-xs leading-relaxed'>
                    <a
                      class='font-medium text-foreground underline underline-offset-4 hover:decoration-2'
                      href={example.href}
                    >
                      {example.detailsLabel}
                    </a>{' '}
                    ·{' '}
                    <a
                      class='font-medium text-foreground underline underline-offset-4 hover:decoration-2'
                      href={example.github}
                    >
                      GitHub
                    </a>
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          class='oe-section oe-next border-b-0 py-16 pb-20'
          id='begin'
          aria-labelledby='next-title'
        >
          <div class='oe-next-grid mx-auto grid w-[min(78rem,calc(100%-2*var(--site-gutter)))] grid-cols-1 items-start gap-8 lg:grid-cols-2 lg:gap-[clamp(2rem,6vw,5rem)]'>
            <div class='oe-next-intro'>
              <h2
                class='text-[clamp(2rem,3.4vw,3.25rem)] leading-[1.1] font-[560] tracking-[-0.02em]'
                id='next-title'
              >
                {zh ? '开始上手' : 'Build your first app'}
              </h2>
              <p class='oe-next-lede mt-4 max-w-[26rem] text-base leading-relaxed text-muted-foreground'>
                {zh
                  ? '生成应用，启动开发服务器，再添加一个不携带客户端 JavaScript 的页面。'
                  : 'Scaffold the app, start the dev server, and add a page that ships no client JavaScript of its own.'}
              </p>
            </div>
            <ul class='oe-next-links m-0 list-none border-t border-border p-0' role='list'>
              <li class='border-b border-border'>
                <a
                  class='flex items-center justify-between gap-4 py-4 text-[15px] font-medium text-foreground no-underline transition-[padding] hover:pr-1 hover:pl-1'
                  href={startHref}
                >
                  {zh ? '快速开始' : 'Getting started'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li class='border-b border-border'>
                <a
                  class='flex items-center justify-between gap-4 py-4 text-[15px] font-medium text-foreground no-underline transition-[padding] hover:pr-1 hover:pl-1'
                  href={examplesHref}
                >
                  {zh ? '示例展示' : 'Examples'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li class='border-b border-border'>
                <a
                  class='flex items-center justify-between gap-4 py-4 text-[15px] font-medium text-foreground no-underline transition-[padding] hover:pr-1 hover:pl-1'
                  href={zh ? '/zh/reference/' : '/reference/'}
                >
                  {zh ? 'API 参考' : 'API reference'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li class='border-b border-border'>
                <a
                  class='flex items-center justify-between gap-4 py-4 text-[15px] font-medium text-foreground no-underline transition-[padding] hover:pr-1 hover:pl-1'
                  href={zh ? '/zh/changelog/' : '/changelog/'}
                >
                  {zh ? '更新日志' : 'Changelog'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
            </ul>
          </div>
        </section>
      </main>
      <div class='contents' innerHTML={props.footerHtml} trustedHtml />
    </div>
  );
}
