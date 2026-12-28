import type { TrustedHtml } from '@openelement/element';
import { formatKb } from '../site-metrics-format.ts';

/**
 * The bilingual homepage, rebuilt on the pre-Beta-3 openElement information
 * architecture: release chip, two-line display title, install command and
 * glossary on the left; a real product window on the right; the evidence
 * strip; "From source to browser"; the two-lane showcase; proof links; and
 * the closing "Build your first app" band.
 *
 * Every interactive piece is a real site island: `oe-hero-island` (DSD +
 * signals), `oe-xray-tabs` (light-DOM Basecoat tabs), `oe-quote-lane`
 * (light-DOM signals) and the server-rendered Lit lane (`oe-lit-quote`,
 * hydrated only when visible). The copy stays in TSX; the measured build
 * facts arrive from the same production build.
 */
export interface HomePageProps {
  lang: string;
  headerHtml: TrustedHtml;
  footerHtml: TrustedHtml;
  pages: number;
  /** Homepage JavaScript loaded on load: initial graph + eager island chunks. */
  homepageJsRaw: number;
  homepageJsGzip: number;
  /** Initial module graph (scripts + module preloads + static imports). */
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
  const releaseHref = zh
    ? '/zh/guides/updates/a-clearer-open-element-site/'
    : '/guides/updates/a-clearer-open-element-site/';
  const comparisonHref = zh
    ? '/zh/guides/migration/beta2/architecture/architecture/'
    : '/guides/migration/beta2/architecture/architecture/';
  const glossIslandHref = zh ? '/zh/core/components/' : '/core/components/';
  const glossDsdHref = zh ? '/zh/guides/styling/#shadow-roots' : '/guides/styling/#shadow-roots';
  const glossHydrationHref = zh
    ? '/zh/guides/migration/beta2/guide/islands-and-ssr/'
    : '/guides/migration/beta2/guide/islands-and-ssr/';
  return (
    <div class='oe-shell'>
      <a class='skip-link' href='#main-content'>
        {zh ? '跳到正文' : 'Skip to content'}
      </a>
      <div class='contents' innerHTML={props.headerHtml} trustedHtml />
      <main id='main-content' tabindex='-1'>
        <section class='oe-hero' aria-labelledby='hero-title'>
          <div class='oe-wrap oe-hero-grid'>
            <div class='oe-hero-intro'>
              <a class='oe-release' href={releaseHref}>
                <span class='oe-release-dot' aria-hidden='true' />
                <span>{zh ? 'Beta 3 候选版' : 'Beta 3 candidate'}</span>
                <span class='oe-release-version'>v1.0.0-beta.3</span>
                <span class='oe-release-arrow' aria-hidden='true'>
                  →
                </span>
              </a>
              <h1 class='oe-hero-title' id='hero-title'>
                <span>{zh ? '用浏览器原生能力' : 'Build with'}</span>{' '}
                <span class='oe-hero-accent'>{zh ? '构建应用。' : 'the browser.'}</span>
              </h1>
              <p class='oe-hero-desc'>
                {zh
                  ? '用浏览器原生 Web Components 构建应用。Beta 3 只发布三个包——Element、Router 与 Create；页面以可直接阅读的 HTML 抵达，JavaScript 只在用户交互处加载。'
                  : 'Build apps with native Web Components. Beta 3 ships three packages — Element, Router and Create — and pages arrive as ready-to-read HTML, with JavaScript loading only where users interact.'}
              </p>
              <div class='oe-hero-actions'>
                <a class='oe-button oe-button-primary' href={startHref}>
                  {zh ? '开始构建' : 'Start building'}
                  <span aria-hidden='true'>→</span>
                </a>
                <a class='oe-button oe-button-ghost' href={docsHref}>
                  {zh ? '阅读文档' : 'Read the docs'}
                </a>
              </div>
              <a class='oe-demo-jump' href='#home-live-demo'>
                {zh ? '试用实时报价' : 'Try the live quote'}
              </a>
              <div
                class='oe-command'
                role='group'
                aria-label={zh ? '安装命令' : 'Install command'}
                aria-describedby='home-install-requirements'
              >
                <span class='oe-command-prompt' aria-hidden='true'>
                  $
                </span>
                <code id='home-install-command' tabindex='0'>
                  npm create @openelement my-app
                </code>
                <button
                  type='button'
                  class='oe-copy'
                  data-copy-target='home-install-command'
                  data-copy-label={zh ? '复制' : 'Copy'}
                  data-copied-label={zh ? '已复制' : 'Copied'}
                  hidden
                >
                  {zh ? '复制' : 'Copy'}
                </button>
              </div>
              <p id='home-install-requirements' class='oe-command-note'>
                {zh ? '需要 Node.js 22.12+。' : 'Requires Node.js 22.12+.'}{' '}
                <a href={startHref}>{zh ? '环境配置指南' : 'Setup guide'}</a>
              </p>
              <p class='oe-release-note'>
                {zh
                  ? 'Beta 3 候选版 · 在获得发布授权前通过本地压缩包分发。详见'
                  : 'Beta 3 candidate · distributed as local tarballs until a release is authorized. See the '}
                <a href={releaseHref}>{zh ? '迁移指南' : 'migration guide'}</a>.
              </p>
              <dl class='oe-gloss'>
                <dt>
                  <a href={glossIslandHref}>{zh ? '交互岛（island）' : 'Island'}</a>
                </dt>
                <dd>
                  {zh
                    ? '一个自行水合的交互组件；页面其余部分已经可读，不必等它。'
                    : 'one interactive component that hydrates on its own after the page is already readable.'}
                </dd>
                <dt>
                  <a href={glossDsdHref}>
                    {zh ? '声明式 Shadow DOM（DSD）' : 'Declarative Shadow DOM'}
                  </a>
                </dt>
                <dd>
                  {zh
                    ? '浏览器能在脚本加载前直接从 HTML 渲染影子树。'
                    : 'lets the browser render a shadow root from HTML before JavaScript loads.'}
                </dd>
                <dt>
                  <a href={glossHydrationHref}>{zh ? '水合' : 'Hydration'}</a>
                </dt>
                <dd>
                  {zh
                    ? '浏览器把交互逻辑绑定到服务端已经渲染好的 HTML 上。'
                    : 'makes an island’s existing HTML interactive.'}
                </dd>
              </dl>
            </div>

            <figure class='oe-window' id='home-live-demo'>
              <figcaption class='oe-window-head'>
                <span class='oe-window-file'>oe-hero-island.tsx</span>
                <span class='oe-window-stamp'>
                  {zh ? '构建使用的源码' : 'Source used in this build'}
                </span>
              </figcaption>
              <div class='oe-window-body'>
                <div class='oe-demo'>
                  <div class='oe-demo-head'>
                    <span class='oe-demo-label'>
                      <span class='oe-demo-index'>01</span> HTML ·{' '}
                      {zh ? '服务端输出' : 'server output'}
                    </span>
                    <span class='oe-demo-state'>
                      <span class='oe-demo-dot' aria-hidden='true' />
                      {zh ? '由服务端渲染' : 'Rendered on the server'}
                    </span>
                  </div>
                  <div class='oe-demo-region'>
                    <span class='oe-region-label'>
                      <span class='oe-demo-index'>02</span> DSD · #shadow-root
                    </span>
                    <oe-hero-island price='24' lang={props.lang}></oe-hero-island>
                  </div>
                </div>
                <div class='oe-window-rule' />
                <oe-xray-tabs lang={props.lang}>
                  <div class='xray-root'>
                    <div class='xray-toolbar'>
                      <span class='oe-panel-label'>
                        <span class='oe-live-dot' aria-hidden='true' />
                        {zh ? '渲染剖面' : 'Rendering X-Ray'}
                      </span>
                      <button
                        type='button'
                        class='btn xray-snapshot-toggle'
                        data-variant='ghost'
                        data-size='sm'
                        data-xray-toggle
                        aria-pressed='false'
                      >
                        {zh ? 'No-JS 快照' : 'No-JS Snapshot'}
                      </button>
                    </div>
                    <div class='tabs xray-tabs'>
                      <div
                        role='tablist'
                        aria-orientation='horizontal'
                        aria-label={zh ? '渲染层视图' : 'Rendering layers'}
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
                          01 SSR HTML{' '}
                          <span class='oe-tab-reading'>{zh ? '服务端输出' : 'server output'}</span>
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
                          {'02 DSD <template>'}{' '}
                          <span class='oe-tab-reading'>{zh ? '影子树' : 'shadow root'}</span>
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
                          03 Island JS <span class='oe-tab-reading'>{zh ? 'chunk' : 'chunk'}</span>
                        </button>
                      </div>
                      <div
                        role='tabpanel'
                        id='xray-panel-ssr'
                        class='xray-panel'
                        data-xray-panel='ssr'
                        aria-labelledby='xray-tab-ssr'
                      >
                        <p class='oe-xray-note'>
                          {zh
                            ? 'SSR 真实输出的宿主标签（与页面 DOM 逐字一致）。'
                            : 'The real host tag emitted by SSR (verbatim from this page’s DOM).'}
                        </p>
                        <pre
                          class='oe-code oe-code-scroll'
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
                        class='xray-panel'
                        data-xray-panel='dsd'
                        aria-labelledby='xray-tab-dsd'
                        hidden
                      >
                        <p class='oe-xray-note'>
                          {zh
                            ? '真实 DSD 模板与极薄结构 CSS，由构建内联进文档。'
                            : 'The real DSD template and its thin structural CSS, inlined into the document by the build.'}
                        </p>
                        <pre
                          class='oe-code oe-code-scroll'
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
                <div class='oe-window-rule' />
                <div class='oe-source'>
                  <div class='oe-source-head'>
                    <span class='oe-source-label' id='hero-source-label'>
                      {zh ? '组件主体' : 'Component body'}
                    </span>
                    <button
                      type='button'
                      class='oe-copy oe-copy-outline'
                      data-copy-target='hero-source-code'
                      data-copy-label={zh ? '复制源码' : 'Copy source'}
                      data-copied-label={zh ? '已复制' : 'Copied'}
                      hidden
                    >
                      {zh ? '复制源码' : 'Copy source'}
                    </button>
                  </div>
                  <div class='oe-source-view' id='hero-source-view'>
                    <pre
                      class='oe-code oe-source-code'
                      id='hero-source-code'
                      tabindex='0'
                      role='region'
                      aria-labelledby='hero-source-label'
                    >
                      <code>{props.heroSource}</code>
                    </pre>
                  </div>
                  <div class='oe-source-foot'>
                    <button
                      type='button'
                      class='oe-source-toggle'
                      data-source-toggle='hero-source-view'
                      data-view-label={zh ? '查看源码' : 'View source'}
                      data-hide-label={zh ? '收起源码' : 'Hide source'}
                      hidden
                    >
                      {zh ? '查看源码' : 'View source'} · {props.heroSourceLines}{' '}
                      {zh ? '行' : 'lines'}
                    </button>
                  </div>
                </div>
              </div>
            </figure>
          </div>
        </section>

        <section class='oe-evidence' aria-labelledby='home-evidence-title'>
          <div class='oe-wrap'>
            <h2 class='sr-only' id='home-evidence-title'>
              {zh ? '证据' : 'Evidence'}
            </h2>
            <div
              class='oe-evidence-grid'
              data-home-metrics
              data-pages={props.pages}
              data-js-bytes={props.homepageJsRaw}
              data-js-gzip={props.homepageJsGzip}
              data-initial-js-bytes={props.initialJsRaw}
              data-initial-js-gzip={props.initialJsGzip}
              data-hero-chunk-bytes={props.heroChunkRaw}
              data-hero-chunk-gzip={props.heroChunkGzip}
            >
              <div class='oe-evidence-cell'>
                <span class='oe-evidence-value'>0 B</span>
                <span class='oe-evidence-label'>
                  {zh
                    ? '首屏绘制前所需的框架 JavaScript'
                    : 'framework JavaScript required for first paint'}
                </span>
                <span class='oe-evidence-note'>
                  {zh
                    ? '禁用 JavaScript，页面依然完整呈现。'
                    : 'The HTML renders completely with JavaScript disabled.'}
                </span>
              </div>
              <div class='oe-evidence-cell'>
                <span class='oe-evidence-value'>{homepageJsLabel}</span>
                <span class='oe-evidence-label'>
                  {zh ? '首页加载时下载的 JavaScript' : 'homepage JavaScript on load'}
                </span>
                <span class='oe-evidence-note'>{evidenceJsNote}</span>
              </div>
              <div class='oe-evidence-cell'>
                <span class='oe-evidence-value'>{heroChunkLabel}</span>
                <span class='oe-evidence-label'>
                  {zh ? '首屏交互岛 chunk' : 'hero island chunk'}
                </span>
                <span class='oe-evidence-note'>{evidenceHeroNote}</span>
              </div>
              <a class='oe-evidence-cell oe-evidence-link' href={comparisonHref}>
                <span class='oe-evidence-value'>
                  <span class='oe-evidence-link-label'>
                    {zh ? '架构对比' : 'Architecture comparison'}
                    <span class='oe-evidence-arrow' aria-hidden='true'>
                      →
                    </span>
                  </span>
                </span>
                <span class='oe-evidence-note'>
                  {zh ? '只看适配，不做速度排名。' : 'Qualitative fit, no speed ranking.'}
                </span>
              </a>
            </div>
          </div>
        </section>

        <section class='oe-section oe-features' id='element' aria-labelledby='features-title'>
          <div class='oe-wrap'>
            <h2 id='features-title'>{zh ? '从源码到浏览器' : 'From source to browser'}</h2>
            <p class='oe-section-desc'>
              {zh
                ? '用 TSX 编写组件，并决定它们何时接管交互。'
                : 'Write components in TSX and control when they come to life.'}
            </p>
            <ol class='oe-steps' role='list'>
              <li>
                <p class='oe-step-label'>{zh ? '编写' : 'Author'}</p>
                <h3>{zh ? '原生 Web Components' : 'Native Web Components'}</h3>
                <p>
                  {zh
                    ? '把组件定义为 Custom Element，用 TSX 组合，用 signals 管理局部状态。'
                    : 'Define components as Custom Elements. Compose them in TSX and use signals for local state.'}
                </p>
                <a class='oe-text-link' href={docsHref}>
                  {zh ? '了解组件模型' : 'Explore the architecture'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li>
                <p class='oe-step-label'>{zh ? '渲染' : 'Render'}</p>
                <h3>{zh ? '首屏即 HTML' : 'HTML on first paint'}</h3>
                <p>
                  {zh
                    ? '在构建时预渲染页面，或按请求渲染；影子树以声明式 Shadow DOM 抵达浏览器。'
                    : 'Pre-render pages at build time or render on request. Shadow roots arrive as Declarative Shadow DOM.'}
                </p>
                <a class='oe-text-link' href={zh ? '/zh/guides/styling/' : '/guides/styling/'}>
                  {zh ? '了解 DSD 渲染' : 'See how rendering works'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li>
                <p class='oe-step-label'>{zh ? '激活' : 'Activate'}</p>
                <h3>{zh ? '只在需要处加载 JavaScript' : 'JavaScript where it matters'}</h3>
                <p>
                  {zh
                    ? '为每个交互岛选择水合时机：加载时、浏览器空闲时，或滚动进入视口时。'
                    : 'Choose when each interactive island hydrates: on load, when the browser is idle, or when it scrolls into view.'}
                </p>
                <a class='oe-text-link' href={glossHydrationHref}>
                  {zh ? '了解交互岛' : 'Learn about islands'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
            </ol>
          </div>
        </section>

        <section class='oe-section oe-lanes-section' id='lanes' aria-labelledby='lanes-title'>
          <div class='oe-wrap'>
            <h2 id='lanes-title'>{zh ? '两条轨道，同一份 DOM。' : 'Two lanes, one DOM.'}</h2>
            <p class='oe-section-desc'>
              {zh
                ? '左轨是编译出的原生元素，右轨是 Lit 生态里的既有组件。两者共享 :root 设计 token 和一个原生 CustomEvent；没有框架桥接，也没有胶水运行时。'
                : 'The left lane is a compiled native element; the right lane is an existing Lit ecosystem component. They share :root design tokens and one native CustomEvent — no framework bridge, no glue runtime.'}
            </p>
            <div class='oe-lanes'>
              <oe-quote-lane price='24' lang={props.lang}></oe-quote-lane>
              <div class='contents' innerHTML={props.litHtml} trustedHtml />
            </div>
            <div class='oe-proof-grid'>
              <article class='oe-proof'>
                <h3>{zh ? '主题同步' : 'Theme Sync'}</h3>
                <p>
                  {zh
                    ? '用页头的主题开关切换亮/暗：两条轨道都只读 :root 上的同一组 Basecoat 语义变量，没有任何同步代码。'
                    : 'Flip the header theme switch: both lanes read the same Basecoat semantic variables on :root. No sync code at all.'}
                </p>
                <p class='oe-optin-note'>
                  {zh
                    ? '亮暗切换对两轨同时生效，包括 DSD 与 Lit 的 Shadow DOM。'
                    : 'Light/dark reaches both lanes, inside DSD and the Lit shadow root alike.'}
                </p>
              </article>
              <details class='oe-proof'>
                <summary>
                  {zh ? '原生互操作 · 查看 ≤10 行事件代码' : 'Native Interop · see the ≤10 lines'}
                </summary>
                <p>
                  {zh
                    ? '两轨之间只有标准 CustomEvent（冒泡 + composed）。不需要共享 store 或适配层。'
                    : 'Between the lanes there is only a standard CustomEvent (bubbling + composed). No shared store or adapter layer.'}
                </p>
                <pre
                  class='oe-code mt-2'
                  tabindex='0'
                  role='region'
                  aria-label={zh ? '原生事件互操作示例' : 'Native event interop snippet'}
                >
                  <code>{props.interopCode}</code>
                </pre>
              </details>
              <article class='oe-proof'>
                <h3>{zh ? '真实成本对比' : 'Real Cost Comparison'}</h3>
                <p>
                  {zh
                    ? '同一次构建实测的按需 chunk 闭包（原始与 gzip -9 字节），不是示意数字。'
                    : 'Measured on-demand chunk closures from this same build (raw and gzip -9 bytes), not illustrative numbers.'}
                </p>
                <div innerHTML={props.laneCostHtml} trustedHtml />
              </article>
            </div>
          </div>
        </section>

        <section class='oe-section oe-proof-section' id='proof' aria-labelledby='proof-title'>
          <div class='oe-wrap'>
            <h2 id='proof-title'>{zh ? '是实证，不是承诺。' : 'Proof, not promises.'}</h2>
            <p class='oe-section-desc'>
              {zh
                ? '四张 0-JS 卡片，每一条都指向仓库里的真实门禁、契约或构建文件。'
                : 'Four 0-JS cards, each pointing at a real gate, contract or build file in the repository.'}
            </p>
            <div class='oe-bento'>
              <article class='oe-bento-item'>
                <h3>
                  {zh ? '三浏览器真机门禁 + packed consumer' : 'Three browsers, packed consumers'}
                </h3>
                <p>
                  {zh
                    ? 'Chromium、Firefox、WebKit 跑同一套站点与组件门禁；发布前用打包产物做独立消费者构建。'
                    : 'Chromium, Firefox and WebKit run the same site and component gates; releases also build packed-tarball consumers.'}
                </p>
                <p class='oe-bento-links'>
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
              </article>
              <article class='oe-bento-item'>
                <h3>{zh ? '契约与边界纪律' : 'Contracts and boundary discipline'}</h3>
                <p>
                  {zh
                    ? '公开接口快照随 diff 审查；模块边界按职责审查——ADR-0200 已取代 ADR-0189 的物理行数上限。'
                    : 'The public interface snapshot is reviewed in the diff; module boundaries are reviewed by responsibility — ADR-0200 retired ADR-0189’s line ceilings.'}
                </p>
                <p class='oe-bento-links'>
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
              </article>
              <article class='oe-bento-item'>
                <h3>{zh ? 'AI-Agent 原生' : 'Agent-native by contract'}</h3>
                <p>
                  {zh
                    ? '仓库有可执行的 Agent 契约；安装后的手册随包发布，读者与 Agent 拿到同一版本的说明。'
                    : 'The repository carries an executable agent contract; the installed manual ships with the package, so readers and agents get the same version’s instructions.'}
                </p>
                <p class='oe-bento-links'>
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
              </article>
              <article class='oe-bento-item'>
                <h3>
                  {zh ? 'dist-public 与 dist/server 隔离' : 'dist-public vs dist/server isolation'}
                </h3>
                <p>
                  {zh
                    ? '部署只拿 dist-public 的静态文件；构建期服务端 bundle 在静态产物中会被删除，不会泄漏到公开部署。'
                    : 'Deployment receives only the static dist-public output; the build-time server bundle is removed from static output and never leaks into a public deploy.'}
                </p>
                <p class='oe-bento-links'>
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
              </article>
            </div>
          </div>
        </section>

        <section class='oe-section oe-next' id='begin' aria-labelledby='next-title'>
          <div class='oe-wrap oe-next-grid'>
            <div class='oe-next-intro'>
              <h2 id='next-title'>{zh ? '开始上手' : 'Build your first app'}</h2>
              <p class='oe-next-lede'>
                {zh
                  ? '生成应用，启动开发服务器，再添加一个不携带客户端 JavaScript 的页面。'
                  : 'Scaffold the app, start the dev server, and add a page that ships no client JavaScript of its own.'}
              </p>
            </div>
            <ul class='oe-next-links' role='list'>
              <li>
                <a href={startHref}>
                  {zh ? '快速开始' : 'Getting started'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li>
                <a href={zh ? '/zh/reference/element/' : '/reference/element/'}>
                  {zh ? 'API 参考' : 'API reference'}
                  <span aria-hidden='true'>→</span>
                </a>
              </li>
              <li>
                <a href={zh ? '/zh/guides/migration/' : '/guides/migration/'}>
                  {zh ? '迁移指南' : 'Migration guide'}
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
