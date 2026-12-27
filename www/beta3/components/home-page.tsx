import type { TrustedHtml } from '@openelement/element';

/**
 * The bilingual homepage. Every interactive piece is a real site island:
 * `oe-hero-island` (DSD + signals), `oe-xray-tabs` (light-DOM Basecoat tabs),
 * `oe-quote-lane` (light-DOM signals) and the server-rendered Lit lane
 * (`oe-lit-quote`, hydrated only when visible). The copy stays in TSX; the
 * measured build facts arrive from the same production build.
 */
export interface HomePageProps {
  lang: string;
  headerHtml: TrustedHtml;
  footerHtml: TrustedHtml;
  pages: number;
  jsBytes: number;
  jsGzip: number;
  heroHostHtml: string;
  heroDsdHtml: string;
  islandJsHtml: TrustedHtml;
  laneCostHtml: TrustedHtml;
  snapshotHtml: TrustedHtml;
  litHtml: TrustedHtml;
  interopCode: string;
}

export default function HomePage(props: HomePageProps) {
  return (
    <div class='flex min-h-dvh flex-col'>
      <a class='skip-link' href='#main-content'>
        {props.lang === 'zh' ? '跳到正文' : 'Skip to content'}
      </a>
      <div class='contents' innerHTML={props.headerHtml} trustedHtml />
      <main id='main-content' class='flex-1'>
        <section class='oe-hero' aria-labelledby='hero-title'>
          <div class='mx-auto w-full max-w-[88rem] px-4 pb-6 pt-14 sm:px-6 lg:pt-20'>
            <div class='max-w-3xl'>
              <p class='oe-eyebrow'>
                <span class='oe-live-dot' aria-hidden='true' />
                {props.lang === 'zh'
                  ? '编译器优先的 Web Components 框架'
                  : 'A compiler-first Web Components framework'}
              </p>
              <h1 class='oe-hero-title mt-4' id='hero-title'>
                {props.lang === 'zh'
                  ? '顺应浏览器而建。默认输出 0-JS HTML，仅在交互处编译为原生 Custom Element。'
                  : 'Build with the browser. 0-JS HTML by default. Compiled Custom Elements where it moves.'}
              </h1>
              <p class='oe-hero-lede mt-5'>
                {props.lang === 'zh'
                  ? 'TSX 组件被编译成标准 Custom Element。静态路由不发送任何 JavaScript；Declarative Shadow DOM 在任何脚本执行前就已绘制；只有你声明的交互岛才拉取代码。'
                  : 'TSX components compile to standard Custom Elements. Static routes ship zero JavaScript; Declarative Shadow DOM paints before any script runs — and only the islands you asked for fetch code.'}
              </p>
              <div class='mt-7 flex flex-wrap items-center gap-3'>
                <a
                  class='oe-cta-primary'
                  href={
                    props.lang === 'zh' ? '/zh/start/getting-started' : '/start/getting-started'
                  }
                >
                  {props.lang === 'zh' ? '快速开始' : 'Get started'}
                </a>
                <a class='oe-cta-secondary' href='#lanes'>
                  {props.lang === 'zh' ? '查看双轨异构展台' : 'See the two-lane demo'}
                </a>
                <a
                  class='oe-nav-link'
                  href={props.lang === 'zh' ? '/zh/guides/styling' : '/guides/styling'}
                >
                  {props.lang === 'zh' ? '样式与 DSD →' : 'Styling & DSD →'}
                </a>
              </div>
              <p
                class='oe-metrics mt-7'
                data-home-metrics
                data-pages={props.pages}
                data-js-bytes={props.jsBytes}
                data-js-gzip={props.jsGzip}
              >
                <span>
                  <strong>{props.pages}</strong> {props.lang === 'zh' ? '个页面' : 'pages'}
                </span>
                <span>
                  <strong>{props.jsBytes} B</strong>{' '}
                  {props.lang === 'zh' ? '首页初始 JS' : 'homepage initial JS'} ({props.jsGzip} B
                  gzip)
                </span>
                <span>
                  {props.lang === 'zh'
                    ? '数字读取同一次生产构建的 oe-ledger.json'
                    : 'numbers read from the same production build’s oe-ledger.json'}
                </span>
              </p>
            </div>
            <div class='oe-hero-grid mt-10 lg:mt-12'>
              <div>
                <oe-hero-island price='24' lang={props.lang}></oe-hero-island>
                <p class='mt-3 text-xs text-muted-foreground'>
                  {props.lang === 'zh'
                    ? '左：真实的 oe element，Shadow DOM + Signals，服务端输出 DSD。改一下席位数试试校验。'
                    : 'Left: a real oe element — Shadow DOM + Signals, server-rendered as DSD. Change the seat count to try validation.'}
                </p>
              </div>
              <div class='oe-panel overflow-hidden'>
                <div class='oe-panel-head'>
                  <span class='oe-panel-label'>
                    <span class='oe-window-dots' aria-hidden='true'>
                      <i />
                      <i />
                      <i />
                    </span>
                    Live X-Ray
                  </span>
                  <span class='text-xs text-muted-foreground'>
                    {props.lang === 'zh'
                      ? '同一份 HTML 的三种视图'
                      : 'three views of the same HTML'}
                  </span>
                </div>
                <div class='p-4'>
                  <oe-xray-tabs lang={props.lang}>
                    <div class='xray-root'>
                      <div class='xray-toolbar'>
                        <span class='oe-panel-label'>
                          <span class='oe-live-dot' aria-hidden='true' />
                          {props.lang === 'zh' ? '渲染剖面' : 'Rendering X-Ray'}
                        </span>
                        <button
                          type='button'
                          class='btn xray-snapshot-toggle'
                          data-variant='ghost'
                          data-size='sm'
                          data-xray-toggle
                          aria-pressed='false'
                        >
                          {props.lang === 'zh' ? 'No-JS 快照' : 'No-JS Snapshot'}
                        </button>
                      </div>
                      <div class='tabs xray-tabs'>
                        <div
                          role='tablist'
                          aria-orientation='horizontal'
                          aria-label={props.lang === 'zh' ? '渲染层视图' : 'Rendering layers'}
                          class='xray-tablist'
                        >
                          <button
                            type='button'
                            role='tab'
                            id='xray-tab-ssr'
                            data-xray-tab='ssr'
                            aria-controls='xray-panel-ssr'
                            aria-selected='true'
                            tabindex='0'
                          >
                            01 SSR HTML
                          </button>
                          <button
                            type='button'
                            role='tab'
                            id='xray-tab-dsd'
                            data-xray-tab='dsd'
                            aria-controls='xray-panel-dsd'
                            aria-selected='false'
                            tabindex='-1'
                          >
                            {'02 DSD <template>'}
                          </button>
                          <button
                            type='button'
                            role='tab'
                            id='xray-tab-js'
                            data-xray-tab='js'
                            aria-controls='xray-panel-js'
                            aria-selected='false'
                            tabindex='-1'
                          >
                            03 Island JS
                          </button>
                        </div>
                        <div
                          role='tabpanel'
                          id='xray-panel-ssr'
                          class='xray-panel'
                          data-xray-panel='ssr'
                          aria-labelledby='xray-tab-ssr'
                        >
                          <p class='mb-2 text-xs text-muted-foreground'>
                            {props.lang === 'zh'
                              ? 'SSR 真实输出的宿主标签（与页面 DOM 逐字一致）。'
                              : 'The real host tag emitted by SSR (verbatim from this page’s DOM).'}
                          </p>
                          <pre class='oe-code oe-code-scroll' tabindex='0'>
                            <code>{props.heroHostHtml}</code>
                          </pre>
                        </div>
                        <div
                          role='tabpanel'
                          id='xray-panel-dsd'
                          class='xray-panel'
                          data-xray-panel='dsd'
                          aria-labelledby='xray-tab-dsd'
                          hidden
                        >
                          <p class='mb-2 text-xs text-muted-foreground'>
                            {props.lang === 'zh'
                              ? '真实 DSD 模板与极薄结构 CSS 随 SSR 输出（外链样式表，不是全量 Tailwind）。'
                              : 'The real DSD template and its thin structural CSS (a small linked sheet, not a Tailwind copy).'}
                          </p>
                          <pre class='oe-code oe-code-scroll' tabindex='0' data-hero-dsd>
                            <code>{props.heroDsdHtml}</code>
                          </pre>
                        </div>
                        <div
                          role='tabpanel'
                          id='xray-panel-js'
                          class='xray-panel'
                          data-xray-panel='js'
                          aria-labelledby='xray-tab-js'
                          hidden
                        >
                          <div innerHTML={props.islandJsHtml} trustedHtml />
                        </div>
                      </div>
                      <div class='xray-snapshot'>
                        <div innerHTML={props.snapshotHtml} trustedHtml />
                      </div>
                    </div>
                  </oe-xray-tabs>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class='oe-section' id='lanes' aria-labelledby='lanes-title'>
          <div class='mx-auto w-full max-w-[88rem] px-4 sm:px-6'>
            <div class='mb-8 max-w-2xl'>
              <p class='oe-panel-label'>Two Lanes, One DOM</p>
              <h2 class='mt-2 text-3xl font-semibold tracking-tight sm:text-4xl' id='lanes-title'>
                {props.lang === 'zh' ? '两条轨道，同一份 DOM。' : 'Two lanes, one DOM.'}
              </h2>
              <p class='oe-section-lead mt-3'>
                {props.lang === 'zh'
                  ? '左轨是编译出的原生元素，右轨是 Lit 生态里的既有组件。两者共享 :root 设计 token 和一个原生 CustomEvent；没有框架桥接，也没有胶水运行时。'
                  : 'The left lane is a compiled native element; the right lane is an existing Lit ecosystem component. They share :root design tokens and one native CustomEvent — no framework bridge, no glue runtime.'}
              </p>
            </div>
            <div class='oe-lanes'>
              <oe-quote-lane price='24' lang={props.lang}></oe-quote-lane>
              <div class='contents' innerHTML={props.litHtml} trustedHtml />
            </div>
            <div class='oe-proof-grid'>
              <article class='oe-proof'>
                <h3>
                  <span aria-hidden='true'>◐</span>
                  {props.lang === 'zh' ? 'Theme Sync' : 'Theme Sync'}
                </h3>
                <p>
                  {props.lang === 'zh'
                    ? '用页头的主题开关切换亮/暗：两条轨道都只读 :root 上的同一组 Basecoat 语义变量，没有任何同步代码。'
                    : 'Flip the header theme switch: both lanes read the same Basecoat semantic variables on :root. No sync code at all.'}
                </p>
                <p class='oe-optin-note'>
                  {props.lang === 'zh'
                    ? '亮暗切换对两轨同时生效，包括 DSD 与 Lit 的 Shadow DOM。'
                    : 'Light/dark reaches both lanes, inside DSD and the Lit shadow root alike.'}
                </p>
              </article>
              <details class='oe-proof'>
                <summary>
                  {props.lang === 'zh'
                    ? 'Native Interop · 查看 ≤10 行事件代码'
                    : 'Native Interop · see the ≤10 lines'}
                </summary>
                <p>
                  {props.lang === 'zh'
                    ? '两轨之间只有标准 CustomEvent（冒泡 + composed）。不需要共享 store 或适配层。'
                    : 'Between the lanes there is only a standard CustomEvent (bubbling + composed). No shared store or adapter layer.'}
                </p>
                <pre class='oe-code mt-2' tabindex='0'>
                  <code>{props.interopCode}</code>
                </pre>
              </details>
              <article class='oe-proof'>
                <h3>
                  <span aria-hidden='true'>◑</span>
                  {props.lang === 'zh' ? 'Real Cost Comparison' : 'Real Cost Comparison'}
                </h3>
                <p>
                  {props.lang === 'zh'
                    ? '同一次构建实测的按需 chunk 闭包（原始与 gzip -9 字节），不是示意数字。'
                    : 'Measured on-demand chunk closures from this same build (raw and gzip -9 bytes), not illustrative numbers.'}
                </p>
                <div innerHTML={props.laneCostHtml} trustedHtml />
              </article>
            </div>
          </div>
        </section>

        <section class='oe-section' id='proof' aria-labelledby='proof-title'>
          <div class='mx-auto w-full max-w-[88rem] px-4 sm:px-6'>
            <div class='mb-8 max-w-2xl'>
              <p class='oe-panel-label'>Proof, not promises</p>
              <h2 class='mt-2 text-3xl font-semibold tracking-tight sm:text-4xl' id='proof-title'>
                {props.lang === 'zh' ? '是实证，不是承诺。' : 'Proof, not promises.'}
              </h2>
              <p class='oe-section-lead mt-3'>
                {props.lang === 'zh'
                  ? '四张 0-JS 卡片，每一条都指向仓库里的真实门禁、契约或构建文件。'
                  : 'Four 0-JS cards, each pointing at a real gate, contract or build file in the repository.'}
              </p>
            </div>
            <div class='oe-bento'>
              <article class='card'>
                <header>
                  <h2>
                    {props.lang === 'zh'
                      ? '三浏览器真机门禁 + packed consumer'
                      : 'Three browsers, packed consumers'}
                  </h2>
                  <p>
                    {props.lang === 'zh'
                      ? 'Chromium、Firefox、WebKit 跑同一套站点与组件门禁；发布前用打包产物做独立消费者构建。'
                      : 'Chromium, Firefox and WebKit run the same site and component gates; releases also build packed-tarball consumers.'}
                  </p>
                </header>
                <section>
                  <p>
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/.github/workflows/autoflow-ci.yml'
                    >
                      .github/workflows/autoflow-ci.yml
                    </a>{' '}
                    ·{' '}
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/tree/main/tests/e2e'
                    >
                      tests/e2e
                    </a>
                  </p>
                </section>
              </article>
              <article class='card'>
                <header>
                  <h2>
                    {props.lang === 'zh' ? '契约与边界纪律' : 'Contracts and boundary discipline'}
                  </h2>
                  <p>
                    {props.lang === 'zh'
                      ? '公开接口快照随 diff 审查；模块边界按职责审查——ADR-0200 已取代 ADR-0189 的物理行数上限。'
                      : 'The public interface snapshot is reviewed in the diff; module boundaries are reviewed by responsibility — ADR-0200 retired ADR-0189’s line ceilings.'}
                  </p>
                </header>
                <section>
                  <p>
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/docs/release/public-interface-snapshot.json'
                    >
                      public-interface-snapshot.json
                    </a>{' '}
                    ·{' '}
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/docs/adr/ADR-0200-module-boundaries.md'
                    >
                      ADR-0200
                    </a>
                  </p>
                </section>
              </article>
              <article class='card'>
                <header>
                  <h2>{props.lang === 'zh' ? 'AI-Agent 原生' : 'Agent-native by contract'}</h2>
                  <p>
                    {props.lang === 'zh'
                      ? '仓库有可执行的 Agent 契约；安装后的手册随包发布，读者与 Agent 拿到同一版本的说明。'
                      : 'The repository carries an executable agent contract; the installed manual ships with the package, so readers and agents get the same version’s instructions.'}
                  </p>
                </header>
                <section>
                  <p>
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/docs/agent-contract.md'
                    >
                      docs/agent-contract.md
                    </a>{' '}
                    ·{' '}
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/docs/adr/ADR-0196-installed-manual.md'
                    >
                      ADR-0196 installed manual
                    </a>
                  </p>
                </section>
              </article>
              <article class='card'>
                <header>
                  <h2>
                    {props.lang === 'zh'
                      ? 'dist-public 与 dist/server 隔离'
                      : 'dist-public vs dist/server isolation'}
                  </h2>
                  <p>
                    {props.lang === 'zh'
                      ? '部署只拿 dist-public 的静态文件；构建期服务端 bundle 在静态产物中会被删除，不会泄漏到公开部署。'
                      : 'Deployment receives only the static dist-public output; the build-time server bundle is removed from static output and never leaks into a public deploy.'}
                  </p>
                </header>
                <section>
                  <p>
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/www/beta3/build.mjs'
                    >
                      www/beta3/build.mjs
                    </a>{' '}
                    ·{' '}
                    <a
                      class='oe-bento-link'
                      href='https://github.com/open-element/openelement/blob/main/docs/architecture/beta3-spec.md'
                    >
                      beta3-spec.md
                    </a>
                  </p>
                </section>
              </article>
            </div>
          </div>
        </section>
      </main>
      <div class='contents' innerHTML={props.footerHtml} trustedHtml />
    </div>
  );
}
