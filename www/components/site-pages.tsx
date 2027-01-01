/**
 * Server TSX bodies for the site's static information-architecture pages.
 * The generated page modules wrap these in the shared `DocShell`.
 */
import type { TrustedHtml } from '@openelement/element';
import type { HeaderNavItem } from '../navigation.ts';
import { OROS_RELEASE, SITE_RELEASE } from '../releases.ts';
import { SiteFooter, SiteHeader } from '../site-html.tsx';

const CARD = 'card gap-2 rounded-xl border border-border bg-card p-5 ring-0';
const LINK = 'font-medium text-foreground underline underline-offset-4 hover:decoration-2';
const H2 = 'text-[1.875rem] leading-tight font-semibold tracking-[-0.02em]';
const REPO = 'https://github.com/open-element/openelement';

export function BlogIndex(props: { lang: string }) {
  const zh = props.lang === 'zh';
  const href = zh
    ? '/zh/blog/why-build-a-new-web-components-framework/'
    : '/blog/why-build-a-new-web-components-framework/';
  const blogCard = CARD + ' gap-3';
  const linkClass = LINK;
  return (
    <article class={blogCard}>
      <p class='m-0 font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase'>
        {zh ? '文章' : 'Article'}
      </p>
      <h2 class='m-0 text-2xl leading-tight font-semibold tracking-[-0.02em]'>
        <a
          class='text-foreground no-underline hover:underline hover:decoration-1 hover:underline-offset-4'
          href={href}
        >
          {zh
            ? '为什么构建一个新的 Web Components 框架：openElement'
            : 'Why build a new Web Components framework: openElement'}
        </a>
      </h2>
      <p class='m-0 max-w-[65ch] text-[15px] leading-relaxed text-muted-foreground'>
        {zh
          ? 'Web Components 为什么缺少全栈层，以及 openElement 如何做到首屏 0 B 框架 JS、交互岛比 Lit 更轻。'
          : 'Why Web Components lack a full-stack layer, and how openElement ships 0 B first-paint framework JS and islands lighter than Lit.'}
      </p>
      <p class='m-0 text-sm'>
        <a class={linkClass} href={href}>
          {zh ? '阅读文章' : 'Read the article'} →
        </a>
      </p>
    </article>
  );
}

export function ChangelogPage(props: {
  lang: string;
  latestHtml: TrustedHtml;
  history: readonly { version: string }[];
}) {
  const zh = props.lang === 'zh';
  const versionId = 'version-' + SITE_RELEASE;
  const release = SITE_RELEASE;
  const h2Class = H2 + ' mb-3';
  const changelogHref = REPO + '/blob/main/CHANGELOG.md';
  const orosHref = REPO + '/blob/main/oros/CHANGELOG.md';
  const linkClass = LINK;
  const orosLabel = 'Oros ' + OROS_RELEASE;
  return (
    <section id={versionId}>
      <h2 class={h2Class}>{release}</h2>
      <div
        class='max-w-[70ch] text-[15px] leading-relaxed'
        innerHTML={props.latestHtml}
        trustedHtml
      />
      <section class='mt-10 border-t border-border pt-6'>
        <h2 class='mb-3 text-xl leading-tight font-semibold tracking-[-0.02em]'>
          {zh ? '历史版本' : 'History'}
        </h2>
        <ul class='m-0 max-w-[70ch] list-none p-0 text-[15px] leading-relaxed'>
          {props.history.map((entry) => (
            <li key={entry.version} class='border-b border-border py-2 font-mono text-[13px]'>
              {entry.version}
            </li>
          ))}
        </ul>
      </section>
      <p class='mt-6 text-sm'>
        <a class={linkClass} href={changelogHref}>
          {zh ? '完整 CHANGELOG（GitHub）' : 'Full CHANGELOG on GitHub'}
        </a>{' '}
        ·{' '}
        <a class={linkClass} href={orosHref}>
          {orosLabel}
        </a>
      </p>
    </section>
  );
}

export function ContributingPage(props: { lang: string }) {
  const zh = props.lang === 'zh';
  const h2Class = H2 + ' mb-3';
  const contributingHref = REPO + '/blob/main/CONTRIBUTING.md';
  const interopHref = zh ? '/zh/guides/interop/' : '/guides/interop/';
  const docsHref = zh ? '/zh/docs/' : '/docs/';
  const linkClass = LINK;
  const cardClass = CARD;
  return (
    <div class='contents'>
      <section id='development-setup'>
        <h2 class={h2Class}>{zh ? '开发环境' : 'Development setup'}</h2>
        <p class='max-w-[70ch] text-[15px] leading-relaxed'>
          {props.lang === 'zh' ? (
            <span>
              使用 <code>.node-version</code> 指定的 Node 版本与 <code>package.json</code> 中{' '}
              <code>packageManager</code> 固定的 pnpm
              版本。在仓库根目录安装锁定依赖，然后运行一个针对性的测试。
            </span>
          ) : (
            <span>
              Use the Node version in <code>.node-version</code> and the pnpm version pinned by{' '}
              <code>packageManager</code> in <code>package.json</code>. From the repository root,
              install the locked dependencies and run one focused test.
            </span>
          )}
        </p>
        <pre class='my-3 overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--site-code-foreground)]'>
          <code>
            {
              'pnpm install --frozen-lockfile\npnpm exec vitest run "--project=!element-browser*" tools/repo/gate.test.ts'
            }
          </code>
        </pre>
      </section>
      <section id='before-a-pull-request' class='mt-10'>
        <h2 class={h2Class}>{zh ? '提交 PR 之前' : 'Before a pull request'}</h2>
        <ul class='max-w-[70ch] text-[15px] leading-relaxed'>
          <li>
            {zh
              ? '站点改动：编辑 www（文档位于 www/content），然后运行 pnpm exec vp run site:build、@openelement/www 测试任务与 pnpm --filter @openelement/www run e2e:chromium。'
              : 'Website changes: edit www (docs under www/content), then run pnpm exec vp run site:build, the @openelement/www test task and pnpm --filter @openelement/www run e2e:chromium.'}
          </li>
          <li>
            {zh
              ? '跨包改动：运行 pnpm run check，并对受影响的包运行对应测试；新增或变更所有权边界时同步更新 seams 登记。'
              : 'Cross-package changes: run pnpm run check and the affected package suites; update the seams registry when an ownership boundary changes.'}
          </li>
          <li>
            {zh
              ? '公开 API、导出映射、发布包集合、安全/信任边界或平台策略的变化需要一份 ADR。'
              : 'Changes to public APIs, export maps, the published package set, security/trust boundaries or platform policy need an ADR.'}
          </li>
          <li>
            {zh
              ? '每个提交需携带 Developer Certificate of Origin（git commit -s）；使用 Conventional Commits（fix、feat、docs、chore、refactor、test、ci、release）。'
              : 'Every commit carries the Developer Certificate of Origin (git commit -s); use Conventional Commits (fix, feat, docs, chore, refactor, test, ci, release).'}
          </li>
        </ul>
      </section>
      <section id='where-to-help' class='mt-10'>
        <h2 class={h2Class}>{zh ? '可以帮忙的地方' : 'Where to help'}</h2>
        <div class='grid grid-cols-1 gap-4 sm:grid-cols-3'>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>
              {zh ? '试用 starter' : 'Try the starter'}
            </h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? '按 README 的源码预览步骤生成一个临时 starter，报告实际观察到的行为。'
                : 'Generate a temporary starter from the README source-preview steps and report what you observe.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={contributingHref}>
                {zh ? '阅读贡献指南' : 'Read CONTRIBUTING'}
              </a>
            </p>
          </article>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>
              {zh ? '测试第三方组件' : 'Test a third-party component'}
            </h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? '把既有 Lit 或 Custom Element 放进 Router 的 DSD 与按需水合通道里试。'
                : 'Put an existing Lit or Custom Element through Router’s DSD and lazy-hydration lane.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={interopHref}>
                {zh ? 'Lit 与独立互操作' : 'Lit and standalone interop'}
              </a>
            </p>
          </article>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>
              {zh ? '修正文档示例' : 'Fix a documentation example'}
            </h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? '文档示例来自可运行源码；发现不一致时直接更新对应的 www/content。'
                : 'Docs examples come from runnable sources; update the matching www/content when they drift.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={docsHref}>
                {zh ? '查看文档首页' : 'Open Documentation'}
              </a>
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}

export function RoadmapPage(props: { lang: string }) {
  const zh = props.lang === 'zh';
  const h2Class = H2 + ' mb-3';
  const releasesHref = REPO + '/releases';
  const changelogHref = REPO + '/blob/main/CHANGELOG.md';
  const linkClass = LINK;
  return (
    <div class='contents'>
      <section id='today'>
        <h2 class={h2Class}>{zh ? '现在可用' : 'Available today'}</h2>
        <ul class='max-w-[70ch] text-[15px] leading-relaxed'>
          <li>
            {zh
              ? 'HTML 优先的全栈应用：普通 TSX 页面默认零 JS 静态输出；交互组件编译为原生 Custom Element，支持 DSD、按需水合与 Lit 互操作。'
              : 'HTML-first full-stack apps: ordinary TSX pages ship zero-JS static output by default; interactive components compile to native Custom Elements with DSD, on-demand hydration and Lit interop.'}
          </li>
          <li>
            {zh
              ? '原生表单与路由：无 JS 可提交的原生表单、Form 增强、action/validation/CSRF、loader、API 路由与标准 WinterCG 处理器。'
              : 'Native forms and routing: forms that submit without JavaScript, Form enhancement, actions/validation/CSRF, loaders, API routes and standard WinterCG handlers.'}
          </li>
          <li>
            {zh
              ? '可移植组件：同一个 Custom Element 可以独立运行在 Vite 页面，也可以放进 Router 应用或与 Lit 等组件库混用。'
              : 'Portable components: the same Custom Element can run standalone in a Vite page, inside a Router app, or alongside Lit and other component libraries.'}
          </li>
        </ul>
        <p class='mt-4 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground'>
          {zh
            ? '后续里程碑按实际进展更新，本页不承诺发布日期。'
            : 'Future milestones are updated as work lands; this page does not promise dates.'}
        </p>
      </section>
      <section id='how-we-build' class='mt-10'>
        <h2 class={h2Class}>{zh ? '设计取舍' : 'How we build'}</h2>
        <ul class='max-w-[70ch] text-[15px] leading-relaxed'>
          <li>
            {zh
              ? '浏览器原生标准：Custom Elements、Declarative Shadow DOM、原生表单与 Fetch/WinterCG 处理器。'
              : 'Browser-native standards: Custom Elements, Declarative Shadow DOM, native forms and Fetch/WinterCG handlers.'}
          </li>
          <li>
            {zh
              ? '公开包：@openelement/element、@openelement/router 与 @openelement/create。'
              : 'Public packages: @openelement/element, @openelement/router and @openelement/create.'}
          </li>
          <li>
            {zh
              ? '可选的 Lit DSD 通道与独立的 Oros 内容管线。'
              : 'An optional Lit DSD lane and the independently versioned Oros content pipeline.'}
          </li>
        </ul>
      </section>
      <section id='out-of-scope' class='mt-10'>
        <h2 class={h2Class}>{zh ? '当前不在范围内' : 'Out of current scope'}</h2>
        <ul class='max-w-[70ch] text-[15px] leading-relaxed'>
          <li>
            {zh
              ? '重客户端 SPA（画布编辑器、密集实时仪表盘）或与 React UI 生态深度耦合的团队。'
              : 'Heavy client-side SPAs (canvas editors, dense real-time dashboards) or teams tightly coupled to React UI ecosystems.'}
          </li>
        </ul>
        <p class='mt-6 text-sm'>
          <a class={linkClass} href={releasesHref}>
            {zh ? 'GitHub 发布说明' : 'GitHub releases'}
          </a>{' '}
          ·{' '}
          <a class={linkClass} href={changelogHref}>
            {zh ? '完整 CHANGELOG' : 'Full CHANGELOG'}
          </a>
        </p>
      </section>
    </div>
  );
}

export function ReferenceIndexPage(props: { lang: string }) {
  const zh = props.lang === 'zh';
  const p = zh ? '/zh' : '';
  const h2Class = H2 + ' mb-3';
  const elementHref = p + '/reference/element/';
  const routerHref = p + '/reference/router/';
  const errorsHref = p + '/errors/';
  const orosHref = REPO + '/blob/main/oros/CHANGELOG.md';
  const linkClass = LINK;
  const cardClass = CARD;
  const orosCopy = zh
    ? `参考页覆盖 Element 与 Router 的公开入口，包括 element/css-modules、jsx-runtime、jsx-dev-runtime、router/lit、router/lit/hydrate、router/hono 与 router/vite/http。Oros ${OROS_RELEASE} 作为独立版本发布的内容管线，其变更记录在 `
    : `The reference covers Element’s and Router’s public entries, including element/css-modules, jsx-runtime, jsx-dev-runtime, router/lit, router/lit/hydrate, router/hono and router/vite/http. Oros ${OROS_RELEASE} is the independently versioned content pipeline; its changes live in `;
  return (
    <div class='contents'>
      <section id='browse-the-api'>
        <h2 class={h2Class}>{zh ? '浏览 API' : 'Browse the API'}</h2>
        <div class='grid grid-cols-1 gap-4 lg:grid-cols-3'>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>Element API</h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? 'signals、defineElement、上下文、生命周期与 trustedHtml；由当前源码生成。'
                : 'Signals, defineElement, context, lifecycle and trustedHtml, generated from the current source.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={elementHref}>
                {zh ? '浏览 Element API' : 'Browse Element API'}
              </a>
            </p>
          </article>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>Router API</h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? 'Form、redirect、fail、notFound、loader/action 类型；由当前源码生成。'
                : 'Form, redirect, fail, notFound and the loader/action types, generated from the current source.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={routerHref}>
                {zh ? '浏览 Router API' : 'Browse Router API'}
              </a>
            </p>
          </article>
          <article class={cardClass}>
            <h3 class='text-base leading-snug font-semibold'>{zh ? '错误代码' : 'Error codes'}</h3>
            <p class='m-0 text-sm leading-relaxed text-muted-foreground'>
              {zh
                ? 'Element 与 Router 在构建期和运行期使用的结构化错误代码。'
                : 'Structured error codes emitted by Element and Router at build time and at runtime.'}
            </p>
            <p class='m-0 text-xs leading-relaxed text-muted-foreground'>
              <a class={linkClass} href={errorsHref}>
                {zh ? '浏览错误代码' : 'Browse Error Codes'}
              </a>
            </p>
          </article>
        </div>
      </section>
      <section id='public-surface' class='mt-10'>
        <h2 class={h2Class}>{zh ? '公开表面' : 'Public surface'}</h2>
        <p class='max-w-[70ch] text-[15px] leading-relaxed'>
          {zh
            ? '公开 API 分布在 @openelement/element 与 @openelement/router；@openelement/create 是项目脚手架 CLI。compiler 与 protocol 的源码随 Element 一起打包，不单独发布。'
            : 'The public API lives in @openelement/element and @openelement/router; @openelement/create is the project scaffolder CLI. The compiler and protocol sources ship inside Element instead of as separate packages.'}
        </p>
        <p class='max-w-[70ch] text-[15px] leading-relaxed'>
          {orosCopy}
          <a class={linkClass} href={orosHref}>
            oros/CHANGELOG.md
          </a>
          {zh ? '。' : '.'}
        </p>
      </section>
    </div>
  );
}

export function ErrorsHubPage(props: {
  lang: string;
  groups: readonly { title: string; items: readonly { code: string }[] }[];
}) {
  const zh = props.lang === 'zh';
  const refHref = zh ? '/zh/reference/errors/' : '/reference/errors/';
  const linkClass = LINK;
  return (
    <div class='contents'>
      <p class='mb-6 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground'>
        {zh
          ? '完整的分组清单见下方；相同错误代码的参考视图见 '
          : 'The grouped list is below; the reference view with the same codes lives at '}
        <a class={linkClass} href={refHref}>
          {zh ? '参考 · 错误代码' : 'Reference · Error codes'}
        </a>
        {zh ? '。' : '.'}
      </p>
      {props.groups.map((group) => (
        <section key={group.title} class='mb-7'>
          <h2 class='mb-3 border-b border-border pb-2 font-mono text-base font-semibold'>
            {group.title}
          </h2>
          <ul class='m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1 p-0'>
            {group.items.map((item) => (
              <li key={item.code} class='min-w-0 border-b border-dashed border-border py-1.5'>
                <code class='font-mono text-[13px] [overflow-wrap:anywhere]'>{item.code}</code>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function NotFoundPage(props: { lang: string; headerItems: readonly HeaderNavItem[] }) {
  const zh = props.lang === 'zh';
  const path = zh ? '/zh/404' : '/404';
  const alternate = zh ? '/' : '/zh/';
  const homeHref = zh ? '/zh/' : '/';
  const docsHref = zh ? '/zh/docs/' : '/docs/';
  const referenceHref = zh ? '/zh/reference/' : '/reference/';
  const startHref = zh ? '/zh/start/getting-started/' : '/start/getting-started/';
  return (
    <div class='flex min-h-dvh flex-col bg-background text-foreground antialiased'>
      <a class='skip-link' href='#main-content'>
        {zh ? '跳到正文' : 'Skip to content'}
      </a>
      <SiteHeader
        lang={props.lang}
        path={path}
        alternate={alternate}
        headerItems={props.headerItems}
      />
      <main
        id='main-content'
        class='grid flex-1 place-items-center px-6 py-12 text-center'
        tabindex='-1'
      >
        <div class='grid w-full max-w-4xl justify-items-center gap-3'>
          <p
            class='oe-404-code flex justify-center text-[clamp(7rem,24vw,17rem)] leading-[0.82] font-extrabold tracking-[-0.06em] text-transparent select-none [-webkit-text-stroke:1px_var(--foreground)]'
            aria-hidden='true'
          >
            <span>4</span>
            <span class='text-foreground [-webkit-text-stroke:0]'>0</span>
            <span>4</span>
          </p>
          <h1 class='mt-4 text-[clamp(1.5rem,3vw,2.25rem)] leading-tight font-semibold tracking-[-0.03em] text-muted-foreground'>
            {zh ? '页面未找到' : 'Page not found'}
          </h1>
          <p class='max-w-[34rem] text-[15px] leading-relaxed text-muted-foreground'>
            {zh
              ? '链接可能已经过期，或页面已被移动。'
              : 'This link may be out of date, or the page may have moved.'}
          </p>
          <div class='mt-3 flex flex-wrap justify-center gap-3'>
            <a
              class='btn h-11 gap-2 rounded-lg px-4 text-[15px] font-semibold'
              data-variant='primary'
              data-size='lg'
              href={homeHref}
            >
              {zh ? '返回首页' : 'Back home'}
            </a>
            <a
              class='btn h-11 rounded-lg px-4 text-[15px] font-semibold'
              data-variant='outline'
              data-size='lg'
              href={docsHref}
            >
              {zh ? '阅读文档' : 'Read the docs'}
            </a>
          </div>
          <doc-search class='mt-2 inline-flex'>
            <a
              class='oe-search-trigger btn h-11 rounded-lg px-4 text-sm font-medium'
              data-variant='ghost'
              data-size='lg'
              href={referenceHref}
              data-search-fallback
            >
              {zh ? '搜索文档' : 'Search docs'}
            </a>
          </doc-search>
          <nav
            class='mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground'
            aria-labelledby='popular-heading'
          >
            <p id='popular-heading' class='m-0 tracking-[0.12em] uppercase'>
              {zh ? '常用链接' : 'Useful links'}
            </p>
            <a
              class='inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4 hover:text-foreground'
              href={startHref}
            >
              {zh ? '快速开始' : 'Get started'}
            </a>
            <a
              class='inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4 hover:text-foreground'
              href={referenceHref}
            >
              {zh ? 'API 参考' : 'API reference'}
            </a>
            <a
              class='inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4 hover:text-foreground'
              href={docsHref}
            >
              {zh ? '文档' : 'Documentation'}
            </a>
          </nav>
        </div>
      </main>
      <SiteFooter lang={props.lang} />
    </div>
  );
}
