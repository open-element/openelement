/**
 * The site's static information-architecture pages, generated as direct page
 * modules: `/blog/`, `/examples/`, `/changelog/`, `/contributing/`, `/roadmap/`,
 * `/reference/` and the `/errors/` hub (English + Chinese). The `/docs/` manual
 * landing is generated from Markdown through Oros like every other doc page.
 *
 * Every page renders through the same `renderDocShell` as the documentation
 * and reference pages, so the old header, grouped sidebar, reading column,
 * "On this page" rail and footer stay one implementation.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';
import { alternateSitePath, isZhLang, publicUrlPath, sectionHref } from './navigation.ts';
import { pageHead } from './head.ts';
import { renderDocShell, type OutlineItem } from './site-html.ts';
import { groupedErrorCodes } from './error-codes.ts';
import { navGroups, writeHtmlPageModule } from './site-module.ts';

const REPO = 'https://github.com/open-element/openelement';

interface PageSpec {
  /** Route path without the locale prefix and without a trailing slash. */
  route: string;
  title: { en: string; zh: string };
  description: { en: string; zh: string };
  lede: { en: string; zh: string };
  sectionLabel: { en: string; zh: string };
  html: { en: string; zh: string };
  outline: readonly OutlineItem[];
}

const CARD = 'card gap-2 rounded-xl border border-border bg-card p-5 ring-0';
const LINK = 'font-medium text-foreground underline underline-offset-4 hover:decoration-2';
const H2 = 'text-[1.875rem] leading-tight font-semibold tracking-[-0.02em]';

function pageLink(label: string, href: string): string {
  return '<a class="' + LINK + '" href="' + href + '">' + label + '</a>';
}

function card(title: string, body: string, links: string): string {
  return (
    '<article class="' +
    CARD +
    '"><h3 class="text-base leading-snug font-semibold">' +
    title +
    '</h3><p class="m-0 text-sm leading-relaxed text-muted-foreground">' +
    body +
    '</p><p class="m-0 text-xs leading-relaxed text-muted-foreground">' +
    links +
    '</p></article>'
  );
}

function blogHtml(lang: string): string {
  const zh = isZhLang(lang);
  const href = zh ? '/zh/blog/a-clearer-open-element-site/' : '/blog/a-clearer-open-element-site/';
  return (
    '<article class="' +
    CARD +
    ' gap-3"><p class="m-0 font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">' +
    (zh ? '文章' : 'Article') +
    '</p><h2 class="m-0 text-2xl leading-tight font-semibold tracking-[-0.02em]"><a class="text-foreground no-underline hover:underline hover:decoration-1 hover:underline-offset-4" href="' +
    href +
    '">' +
    (zh ? '更清晰的 openElement 网站' : 'A clearer openElement site') +
    '</a></h2><p class="m-0 max-w-[65ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? '一次站点重建记录：如何用 openElement 的直接页面、Element/Lit 与 Oros 内容管线搭建官网。'
      : 'How the openElement site is built with direct pages, Element/Lit islands and the Oros content pipeline.') +
    '</p><p class="m-0 text-sm"><a class="' +
    LINK +
    '" href="' +
    href +
    '">' +
    (zh ? '阅读文章' : 'Read the article') +
    ' →</a></p></article>'
  );
}

function changelogHtml(lang: string): string {
  const zh = isZhLang(lang);
  return (
    '<section id="version-1.0.0-beta.3"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '1.0.0-beta.3' : '1.0.0-beta.3') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '1.0.0-beta.3 是当前版本线；构建与本地开发使用 Node.js 22.12 或更高版本。'
      : '1.0.0-beta.3 is the current release line; builds and local development require Node.js 22.12 or newer.') +
    '</p><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '<strong>发布包</strong>：公开安装的是 <code>@openelement/element</code>、<code>@openelement/router</code> 与 <code>@openelement/create</code>；compiler 与 protocol 的源码随 Element 一起打包，不再单独发布。'
      : '<strong>Published packages</strong>: install <code>@openelement/element</code>, <code>@openelement/router</code> or <code>@openelement/create</code>; the compiler and protocol sources ship inside Element instead of as separate packages.') +
    '</li><li>' +
    (zh
      ? '<strong>直接页面模块</strong>：页面默认导出函数，并通过具名 <code>head</code>、<code>render</code>、<code>loader</code>、<code>action</code>、<code>actions</code>、<code>staticPaths</code>、<code>middleware</code> 导出声明能力。'
      : '<strong>Direct page modules</strong>: pages default-export a function and declare <code>head</code>, <code>render</code>, <code>loader</code>, <code>action</code>, <code>actions</code>, <code>staticPaths</code> and <code>middleware</code> as named exports.') +
    '</li><li>' +
    (zh
      ? '<strong>一个组件目录</strong>：服务器组件与交互岛都位于 <code>app/components</code>，交互岛用普通 <code>openElement</code> sidecar 声明交付方式。'
      : '<strong>One component directory</strong>: server components and interactive islands both live in <code>app/components</code>; islands declare delivery with a plain <code>openElement</code> sidecar.') +
    '</li><li>' +
    (zh
      ? '<strong>Oros 0.2.2</strong>：内容管线与离线手册生成器，内置 Basecoat 默认主题；本站的文档、参考与首页指标由同一次生产构建生成。'
      : '<strong>Oros 0.2.2</strong>: content pipeline and offline manual generator with a built-in Basecoat default theme; this site’s docs, reference and homepage metrics come from the same production build.') +
    '</li><li>' +
    (zh
      ? '<strong>站点</strong>：Tailwind v4 + Basecoat（仅 CSS，0 B JS）承载布局与组件；Element 编译首屏交互岛，Lit 为可选的按需 DSD 通道。'
      : '<strong>Site</strong>: Tailwind v4 + Basecoat (CSS only, 0 B JS) carry layout and components; Element compiles the hero island and Lit is an opt-in on-demand DSD lane.') +
    '</li></ul><p class="mt-6 text-sm">' +
    pageLink(
      zh ? '完整 CHANGELOG（GitHub）' : 'Full CHANGELOG on GitHub',
      REPO + '/blob/main/CHANGELOG.md',
    ) +
    ' · ' +
    pageLink('Oros 0.2.2', REPO + '/blob/main/oros/CHANGELOG.md') +
    '</p></section>'
  );
}

function contributingHtml(lang: string): string {
  const zh = isZhLang(lang);
  const code = (text: string) =>
    '<pre class="my-3 overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--site-code-foreground)]"><code>' +
    text +
    '</code></pre>';
  return (
    '<section id="development-setup"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '开发环境' : 'Development setup') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '使用 <code>.node-version</code> 指定的 Node 版本与 <code>package.json</code> 中 <code>packageManager</code> 固定的 pnpm 版本。在仓库根目录安装锁定依赖，然后运行一个针对性的测试。'
      : 'Use the Node version in <code>.node-version</code> and the pnpm version pinned by <code>packageManager</code> in <code>package.json</code>. From the repository root, install the locked dependencies and run one focused test.') +
    '</p>' +
    code(
      'pnpm install --frozen-lockfile\npnpm exec vitest run "--project=!element-browser*" tools/repo/gate.test.ts',
    ) +
    '</section><section id="before-a-pull-request" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '提交 PR 之前' : 'Before a pull request') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '站点改动：编辑 <code>www</code>（文档位于 <code>www/content</code>），然后运行 <code>pnpm exec vp run site:build</code>、<code>@openelement/www</code> 测试任务与 <code>pnpm --filter @openelement/www run e2e:chromium</code>。'
      : 'Website changes: edit <code>www</code> (docs under <code>www/content</code>), then run <code>pnpm exec vp run site:build</code>, the <code>@openelement/www</code> test task and <code>pnpm --filter @openelement/www run e2e:chromium</code>.') +
    '</li><li>' +
    (zh
      ? '跨包改动：运行 <code>pnpm run check</code>，并对受影响的包运行对应测试；新增或变更所有权边界时同步更新 seams 登记。'
      : 'Cross-package changes: run <code>pnpm run check</code> and the affected package suites; update the seams registry when an ownership boundary changes.') +
    '</li><li>' +
    (zh
      ? '公开 API、导出映射、发布包集合、安全/信任边界或平台策略的变化需要一份 ADR。'
      : 'Changes to public APIs, export maps, the published package set, security/trust boundaries or platform policy need an ADR.') +
    '</li><li>' +
    (zh
      ? '每个提交需携带 Developer Certificate of Origin（<code>git commit -s</code>）；使用 Conventional Commits（fix、feat、docs、chore、refactor、test、ci、release）。'
      : 'Every commit carries the Developer Certificate of Origin (<code>git commit -s</code>); use Conventional Commits (fix, feat, docs, chore, refactor, test, ci, release).') +
    '</li></ul></section><section id="where-to-help" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '可以帮忙的地方' : 'Where to help') +
    '</h2><div class="grid grid-cols-1 gap-4 sm:grid-cols-3">' +
    card(
      zh ? '试用 starter' : 'Try the starter',
      zh
        ? '按 README 的源码预览步骤生成一个临时 starter，报告实际观察到的行为。'
        : 'Generate a temporary starter from the README source-preview steps and report what you observe.',
      pageLink(zh ? '阅读贡献指南' : 'Read CONTRIBUTING', REPO + '/blob/main/CONTRIBUTING.md'),
    ) +
    card(
      zh ? '测试第三方组件' : 'Test a third-party component',
      zh
        ? '把既有 Lit 或 Custom Element 放进 Router 的 DSD 与按需水合通道里试。'
        : 'Put an existing Lit or Custom Element through Router’s DSD and lazy-hydration lane.',
      pageLink(zh ? 'Lit 与 DSD' : 'Styling and DSD', (zh ? '/zh' : '') + '/guides/styling/'),
    ) +
    card(
      zh ? '修正文档示例' : 'Fix a documentation example',
      zh
        ? '文档示例来自可运行源码；发现不一致时直接更新对应的 <code>www/content</code>。'
        : 'Docs examples come from runnable sources; update the matching <code>www/content</code> when they drift.',
      pageLink(zh ? '查看文档首页' : 'Open Documentation', (zh ? '/zh' : '') + '/docs/'),
    ) +
    '</div></section>'
  );
}

function roadmapHtml(lang: string): string {
  const zh = isZhLang(lang);
  return (
    '<section id="today"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '现在可用' : 'Available today') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '<strong>HTML 优先的全栈应用</strong>：普通 TSX 页面默认零 JS 静态输出；交互组件编译为原生 Custom Element，支持 DSD、按需水合与 Lit 互操作。'
      : '<strong>HTML-first full-stack apps</strong>: ordinary TSX pages ship zero-JS static output by default; interactive components compile to native Custom Elements with DSD, on-demand hydration and Lit interop.') +
    '</li><li>' +
    (zh
      ? '<strong>原生表单与路由</strong>：无 JS 可提交的原生表单、<code>Form</code> 增强、action/validation/CSRF、loader、API 路由与标准 WinterCG 处理器。'
      : '<strong>Native forms and routing</strong>: forms that submit without JavaScript, <code>Form</code> enhancement, actions/validation/CSRF, loaders, API routes and standard WinterCG handlers.') +
    '</li><li>' +
    (zh
      ? '<strong>可移植组件</strong>：同一个 Custom Element 可以独立运行在 Vite 页面，也可以放进 Router 应用或与 Lit 等组件库混用。'
      : '<strong>Portable components</strong>: the same Custom Element can run standalone in a Vite page, inside a Router app, or alongside Lit and other component libraries.') +
    '</li></ul><p class="mt-4 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? '后续里程碑按实际进展更新，本页不承诺发布日期。'
      : 'Future milestones are updated as work lands; this page does not promise dates.') +
    '</p></section><section id="how-we-build" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '设计取舍' : 'How we build') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '浏览器原生标准：Custom Elements、Declarative Shadow DOM、原生表单与 Fetch/WinterCG 处理器。'
      : 'Browser-native standards: Custom Elements, Declarative Shadow DOM, native forms and Fetch/WinterCG handlers.') +
    '</li><li>' +
    (zh
      ? '公开包：<code>@openelement/element</code>、<code>@openelement/router</code> 与 <code>@openelement/create</code>。'
      : 'Public packages: <code>@openelement/element</code>, <code>@openelement/router</code> and <code>@openelement/create</code>.') +
    '</li><li>' +
    (zh
      ? '可选的 Lit DSD 通道与独立的 Oros 内容管线。'
      : 'An optional Lit DSD lane and the independently versioned Oros content pipeline.') +
    '</li></ul></section><section id="out-of-scope" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '当前不在范围内' : 'Out of current scope') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '重客户端 SPA（画布编辑器、密集实时仪表盘）或与 React UI 生态深度耦合的团队。'
      : 'Heavy client-side SPAs (canvas editors, dense real-time dashboards) or teams tightly coupled to React UI ecosystems.') +
    '</li></ul><p class="mt-6 text-sm">' +
    pageLink(zh ? 'GitHub 发布说明' : 'GitHub releases', REPO + '/releases') +
    ' · ' +
    pageLink(zh ? '完整 CHANGELOG' : 'Full CHANGELOG', REPO + '/blob/main/CHANGELOG.md') +
    '</p></section>'
  );
}

function referenceIndexHtml(lang: string): string {
  const zh = isZhLang(lang);
  const p = zh ? '/zh' : '';
  const cards = [
    card(
      zh ? 'Element API' : 'Element API',
      zh
        ? 'signals、defineElement、上下文、生命周期与 trustedHtml；由当前源码生成。'
        : 'Signals, defineElement, context, lifecycle and trustedHtml, generated from the current source.',
      pageLink(zh ? '浏览 Element API' : 'Browse Element API', p + '/reference/element/'),
    ),
    card(
      zh ? 'Router API' : 'Router API',
      zh
        ? 'Form、redirect、fail、notFound、loader/action 类型；由当前源码生成。'
        : 'Form, redirect, fail, notFound and the loader/action types, generated from the current source.',
      pageLink(zh ? '浏览 Router API' : 'Browse Router API', p + '/reference/router/'),
    ),
    card(
      zh ? '错误代码' : 'Error codes',
      zh
        ? 'Element 与 Router 在构建期和运行期使用的结构化错误代码。'
        : 'Structured error codes emitted by Element and Router at build time and at runtime.',
      pageLink(zh ? '浏览错误代码' : 'Browse Error Codes', p + '/errors/'),
    ),
  ].join('');
  return (
    '<section id="browse-the-api"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '浏览 API' : 'Browse the API') +
    '</h2><div class="grid grid-cols-1 gap-4 lg:grid-cols-3">' +
    cards +
    '</div></section>' +
    '<section id="public-surface" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '公开表面' : 'Public surface') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '公开 API 分布在 <code>@openelement/element</code> 与 <code>@openelement/router</code>；<code>@openelement/create</code> 是项目脚手架 CLI。compiler 与 protocol 的源码随 Element 一起打包，不单独发布。'
      : 'The public API lives in <code>@openelement/element</code> and <code>@openelement/router</code>; <code>@openelement/create</code> is the project scaffolder CLI. The compiler and protocol sources ship inside Element instead of as separate packages.') +
    '</p><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '参考页覆盖 Element 与 Router 的公开入口，包括 <code>element/css-modules</code>、<code>jsx-runtime</code>、<code>jsx-dev-runtime</code>、<code>router/lit</code>、<code>router/lit/hydrate</code>、<code>router/hono</code> 与 <code>router/vite/http</code>。Oros 0.2.2 作为独立版本发布的内容管线，其变更记录在 <a class="' +
        LINK +
        '" href="' +
        REPO +
        '/blob/main/oros/CHANGELOG.md">oros/CHANGELOG.md</a>。'
      : 'The reference covers Element’s and Router’s public entries, including <code>element/css-modules</code>, <code>jsx-runtime</code>, <code>jsx-dev-runtime</code>, <code>router/lit</code>, <code>router/lit/hydrate</code>, <code>router/hono</code> and <code>router/vite/http</code>. Oros 0.2.2 is the independently versioned content pipeline; its changes live in <a class="' +
        LINK +
        '" href="' +
        REPO +
        '/blob/main/oros/CHANGELOG.md">oros/CHANGELOG.md</a>.') +
    '</p></section>'
  );
}

const EXAMPLE_CARD = 'card gap-2 rounded-xl border border-border bg-card p-5 ring-0';
const EXAMPLE_CODE =
  'my-2 overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--site-code-foreground)]';

function exampleCard(id: string, title: string, body: string, run: string, links: string): string {
  return (
    '<article class="' +
    EXAMPLE_CARD +
    '" id="' +
    id +
    '"><h3 class="text-base leading-snug font-semibold">' +
    title +
    '</h3><p class="m-0 text-sm leading-relaxed text-muted-foreground">' +
    body +
    '</p><pre class="' +
    EXAMPLE_CODE +
    '"><code>' +
    run +
    '</code></pre><p class="m-0 text-xs leading-relaxed text-muted-foreground">' +
    links +
    '</p></article>'
  );
}

function examplesHtml(lang: string): string {
  const zh = isZhLang(lang);
  const ex = (name: string) => REPO + '/tree/main/examples/' + name;
  const cards = [
    exampleCard(
      'order-editor',
      zh
        ? 'Order editor · 跨岛共享状态与无 JS 表单'
        : 'Order editor · shared islands and no-JS forms',
      zh
        ? '同一个订单与定价模块被两个交互岛复用：TSX 与 JSX 组件、context、slot 与原生表单并存。禁用 JavaScript 后，原生表单仍可提交并回到服务端渲染结果。'
        : 'Two editable islands share one pricing module and currency context across TSX and JSX components, slots and a native form. With JavaScript disabled, the native form still submits and returns to server-rendered HTML.',
      'cd examples/order-editor && npm install\nnpm run typecheck && npm run dev',
      pageLink(
        zh ? 'GitHub 源码：examples/order-editor' : 'GitHub source: examples/order-editor',
        ex('order-editor'),
      ),
    ),
    exampleCard(
      'worker-orders',
      zh
        ? 'Worker orders · Cloudflare Workers 边缘部署'
        : 'Worker orders · Cloudflare Workers edge deployment',
      zh
        ? '原生表单完成登录、下单与私有附件下载；普通 WinterCG fetch 处理器拥有 HTTP 边界，数据与附件通过 Supabase 行级策略保护，并直接部署到 Cloudflare Workers。'
        : 'Native forms handle sign-in, orders and private note downloads. A plain WinterCG fetch handler owns the HTTP boundary, Supabase row-level policies guard data and storage, and the app deploys directly to Cloudflare Workers.',
      'cd examples/worker-orders && npm install\nnpm run build && npm run local',
      pageLink(
        zh ? 'GitHub 源码：examples/worker-orders' : 'GitHub source: examples/worker-orders',
        ex('worker-orders'),
      ),
    ),
    exampleCard(
      'standalone-vite',
      zh ? 'Standalone Vite · 独立组件，无需 Router' : 'Standalone Vite · one component, no Router',
      zh
        ? '只安装 @openelement/element 和 Vite，把一个 TSX 函数组件编译为原生 Custom Element，直接嵌入任何普通页面。适合渐进替换现有站点。'
        : 'Install only @openelement/element and Vite, compile one TSX function component to a native Custom Element and drop it into any ordinary page — a low-risk path for existing sites.',
      'cd examples/standalone-vite && npm install\nnpm run build && npm run preview',
      pageLink(
        zh ? 'GitHub 源码：examples/standalone-vite' : 'GitHub source: examples/standalone-vite',
        ex('standalone-vite'),
      ),
    ),
    exampleCard(
      'lit-quote',
      zh ? 'Lit quote + Mixed quote · Lit 互操作' : 'Lit quote + Mixed quote · Lit interop',
      zh
        ? '服务端渲染 Lit 表单并在浏览器渐进水合；Mixed quote 把 Lit 行项目嵌进原生编辑器，也把原生按钮嵌进 Lit 组件。两个方向都支持无 JS 回退链接。'
        : 'A server-rendered Lit form hydrates progressively. Mixed quote nests Lit line items inside a Native editor and a Native button inside Lit — both directions keep working fallback links without JavaScript.',
      'cd examples/lit-quote && npm install\nnpm run dev\n# also see examples/mixed-quote',
      pageLink(
        zh ? 'GitHub 源码：examples/lit-quote' : 'GitHub source: examples/lit-quote',
        ex('lit-quote'),
      ) +
        ' · ' +
        pageLink(zh ? 'examples/mixed-quote' : 'examples/mixed-quote', ex('mixed-quote')),
    ),
    exampleCard(
      'cloudbase-orders',
      zh ? 'CloudBase orders · Node 容器部署' : 'CloudBase orders · Node container deployment',
      zh
        ? '在 Node 24 容器中运行服务端渲染订单表单、登录会话与私有文本附件；同一个 WinterCG 处理器可以部署到 CloudBase Run，替换存储前可离线运行完整测试。'
        : 'Server-rendered order forms, sessions and private text attachments on a Node 24 container. The same WinterCG handler deploys to CloudBase Run, and its checks run offline before swapping storage providers.',
      'cd examples/cloudbase-orders && npm install\nnpm run build && npm test',
      pageLink(
        zh ? 'GitHub 源码：examples/cloudbase-orders' : 'GitHub source: examples/cloudbase-orders',
        ex('cloudbase-orders'),
      ),
    ),
    exampleCard(
      'quote',
      zh
        ? 'Quote · 原生 POST 表单、校验与无 JS 降级'
        : 'Quote · native POST form, validation and no-JS fallback',
      zh
        ? '只读页面零客户端脚本；/edit 的原生表单 POST 到服务端校验并返回 303/422，脚本禁用时仍能完成报价计算与重试。'
        : 'A read-only page ships no client scripts; the /edit native form POSTs to the server for validation and 303/422 responses, and still calculates and retries with JavaScript disabled.',
      'cd examples/quote && npm install\nnpm run build && npm start',
      pageLink(zh ? 'GitHub 源码：examples/quote' : 'GitHub source: examples/quote', ex('quote')),
    ),
  ].join('');
  return (
    '<section id="showcase"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '可以直接运行的示例' : 'Runnable examples') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '每个示例都有完整源码与本地运行命令。把它们复制到仓库外，按 README 安装依赖即可体验；也可以直接阅读源码，看普通 TSX 如何同时承担静态页面、交互岛与全栈路由。'
      : 'Every example carries full source and local commands. Copy one outside the checkout and follow its README to try it, or read the source to see how ordinary TSX covers static pages, islands and full-stack routing.') +
    '</p></section><section id="showcase-cards" class="mt-8"><div class="grid grid-cols-1 gap-4 lg:grid-cols-2">' +
    cards +
    '</div></section><section id="next-steps" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '接下来' : 'Next steps') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    pageLink(zh ? '快速开始' : 'Getting started', (zh ? '/zh' : '') + '/start/getting-started/') +
    ' · ' +
    pageLink(zh ? '完整示例清单' : 'Full example index', REPO + '/blob/main/examples/README.md') +
    ' · ' +
    pageLink(zh ? '组件模型' : 'Components', (zh ? '/zh' : '') + '/core/components/') +
    ' · ' +
    pageLink(zh ? '表单与 Action' : 'Forms and actions', (zh ? '/zh' : '') + '/guides/forms/') +
    '</p></section>'
  );
}

function errorsHubHtml(lang: string): string {
  const zh = isZhLang(lang);
  const sections = groupedErrorCodes([...elementErrors, ...routerErrors])
    .map(
      ([key, list]) =>
        '<section class="mb-7"><h2 class="mb-3 border-b border-border pb-2 font-mono text-base font-semibold">' +
        key +
        '</h2><ul class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1 p-0">' +
        list
          .map(
            (code) =>
              '<li class="min-w-0 border-b border-dashed border-border py-1.5"><code class="font-mono text-[13px] [overflow-wrap:anywhere]">' +
              code +
              '</code></li>',
          )
          .join('') +
        '</ul></section>',
    )
    .join('');
  return (
    '<p class="mb-6 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? '完整的分组清单见下方；带类型签名的参考也在 <a class="' +
        LINK +
        '" href="/zh/reference/errors/">参考 · 错误代码</a>。'
      : 'The grouped list is below; the reference view with the same codes lives at <a class="' +
        LINK +
        '" href="/reference/errors/">Reference · Error codes</a>.') +
    '</p>' +
    sections
  );
}

const PAGES: readonly PageSpec[] = [
  {
    route: '/blog',
    title: { en: 'Blog', zh: '博客' },
    description: {
      en: 'Notes on building openElement: browser-native pages, islands and the site itself.',
      zh: '关于 openElement 构建实践的记录：浏览器原生页面、交互岛与官网本身。',
    },
    lede: {
      en: 'Notes on browser-native application design and the openElement site.',
      zh: '关于浏览器原生应用设计与 openElement 官网的记录。',
    },
    sectionLabel: { en: 'Blog', zh: '博客' },
    html: { en: blogHtml('en'), zh: blogHtml('zh') },
    outline: [],
  },
  {
    route: '/examples',
    title: { en: 'Examples', zh: '示例展示' },
    description: {
      en: 'Runnable openElement examples: order-editor islands, Cloudflare Workers orders, standalone Vite components, Lit interop and CloudBase deployment.',
      zh: '可直接运行的 openElement 示例：order-editor 交互岛、Cloudflare Workers 订单应用、独立 Vite 组件、Lit 互操作与 CloudBase 部署。',
    },
    lede: {
      en: 'Real applications built with ordinary TSX: zero-JavaScript static pages, native Custom Elements islands, forms, actions and WinterCG deployment.',
      zh: '用普通 TSX 写出的真实应用：零 JavaScript 静态页、原生 Custom Elements 交互岛、表单与 Action，以及 WinterCG 部署。',
    },
    sectionLabel: { en: 'Docs', zh: '文档' },
    html: { en: examplesHtml('en'), zh: examplesHtml('zh') },
    outline: [
      { id: 'showcase', label: 'Runnable examples', level: 2 },
      { id: 'showcase-cards', label: 'Showcase', level: 2 },
      { id: 'next-steps', label: 'Next steps', level: 2 },
    ],
  },
  {
    route: '/changelog',
    title: { en: 'Changelog', zh: '更新日志' },
    description: {
      en: 'What ships in openElement 1.0.0-beta.3: direct page modules, native components, Oros 0.2.2 and the documentation site.',
      zh: 'openElement 1.0.0-beta.3 的内容：直接页面模块、原生组件、Oros 0.2.2 与文档站点。',
    },
    lede: {
      en: 'Release notes for the current openElement version line.',
      zh: '当前 openElement 版本线的发行说明。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    html: { en: changelogHtml('en'), zh: changelogHtml('zh') },
    outline: [{ id: 'version-1.0.0-beta.3', label: '1.0.0-beta.3', level: 2 }],
  },
  {
    route: '/contributing',
    title: { en: 'Contributing', zh: '贡献指南' },
    description: {
      en: 'Develop and verify a change to openElement: setup, site checks, pull requests, ADRs and the DCO.',
      zh: '开发并验证 openElement 改动：环境、站点检查、PR、ADR 与 DCO。',
    },
    lede: {
      en: 'People and coding agents follow the same rules: describe the behavior, verify it, and report what you ran.',
      zh: '人与编码 Agent 遵循同一套规则：描述行为、验证它，并报告你运行了什么。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    html: { en: contributingHtml('en'), zh: contributingHtml('zh') },
    outline: [
      { id: 'development-setup', label: 'Development setup', level: 2 },
      { id: 'before-a-pull-request', label: 'Before a pull request', level: 2 },
      { id: 'where-to-help', label: 'Where to help', level: 2 },
    ],
  },
  {
    route: '/roadmap',
    title: { en: 'Roadmap', zh: '路线图' },
    description: {
      en: 'What openElement delivers today, how it is built, and what is out of scope. No promised dates.',
      zh: 'openElement 今天已提供的能力、构建取舍与当前不在范围内的内容。不承诺日期。',
    },
    lede: {
      en: 'Where openElement is focused today and the boundaries we keep on purpose.',
      zh: 'openElement 当前聚焦的方向，以及有意保持的边界。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    html: { en: roadmapHtml('en'), zh: roadmapHtml('zh') },
    outline: [
      { id: 'today', label: 'Available today', level: 2 },
      { id: 'how-we-build', label: 'How we build', level: 2 },
      { id: 'out-of-scope', label: 'Out of current scope', level: 2 },
    ],
  },
  {
    route: '/reference',
    title: { en: 'API Reference', zh: 'API 参考' },
    description: {
      en: 'openElement public API reference: Element API, Router API and error codes, generated from the current source.',
      zh: 'openElement 公开 API 参考：由当前源码生成的 Element API、Router API 与错误代码。',
    },
    lede: {
      en: 'Look up import paths, signatures and error codes for the public API surface.',
      zh: '查阅公开 API 的导入路径、类型签名与错误代码。',
    },
    sectionLabel: { en: 'Reference', zh: '参考' },
    html: { en: referenceIndexHtml('en'), zh: referenceIndexHtml('zh') },
    outline: [
      { id: 'browse-the-api', label: 'Browse the API', level: 2 },
      { id: 'public-surface', label: 'Public surface', level: 2 },
    ],
  },
  {
    route: '/errors',
    title: { en: 'Error Codes', zh: '错误代码索引' },
    description: {
      en: 'The openElement build and runtime error codes emitted by Element and Router.',
      zh: 'Element 与 Router 在构建期和运行期使用的 openElement 错误代码。',
    },
    lede: {
      en: 'Structured error codes for build-time and runtime diagnostics.',
      zh: '构建期与运行期诊断使用的结构化错误代码；带签名的参考见参考 · 错误代码。',
    },
    sectionLabel: { en: 'Reference', zh: '参考' },
    html: { en: errorsHubHtml('en'), zh: errorsHubHtml('zh') },
    outline: [],
  },
];

export function sitePages(): OpenElementAdapter {
  return {
    name: 'site-pages',
    async virtualRoutes(ctx) {
      const dir = join(ctx.root, '.openElement/site-pages');
      await mkdir(dir, { recursive: true });
      const routes = [];
      for (const lang of ['en', 'zh']) {
        const zh = isZhLang(lang);
        const groups = navGroups(lang);
        for (const page of PAGES) {
          const routePath = (lang === 'zh' ? '/zh' : '') + page.route;
          const path = publicUrlPath(routePath);
          const alternate = alternateSitePath(path);
          const title = page.title[zh ? 'zh' : 'en'];
          const lede = page.lede[zh ? 'zh' : 'en'];
          const description = page.description[zh ? 'zh' : 'en'];
          const zhLabels: Record<string, string> = {
            'start-here': '从这里开始',
            'choose-by-goal': '按目标选择',
            'oros-lit': 'Oros 与 Lit',
            reference: '参考',
            project: '项目',
            'browse-the-api': '浏览 API',
            'public-surface': '公开表面',
            showcase: '可直接运行的示例',
            'showcase-cards': '示例展示',
            'next-steps': '接下来',
            today: '现在可用',
            'how-we-build': '设计取舍',
            'out-of-scope': '当前不在范围内',
            'development-setup': '开发环境',
            'before-a-pull-request': '提交 PR 之前',
            'where-to-help': '可以帮忙的地方',
          };
          const outline = page.outline.map((item) => ({
            ...item,
            label: zh ? (zhLabels[item.id] ?? item.label) : item.label,
          }));
          const body = renderDocShell({
            lang,
            path,
            alternate,
            title,
            lede,
            metaLine: zh ? '版本 1.0.0-beta.3' : 'Version 1.0.0-beta.3',
            sectionLabel: page.sectionLabel[zh ? 'zh' : 'en'],
            sectionHref: sectionHref('/docs/', lang),
            navGroups: groups,
            html: page.html[zh ? 'zh' : 'en'],
            outline,
          });
          const head = pageHead({ title, lang, description, path });
          const name = page.route.replace(/^\//, '').replaceAll('/', '-');
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeHtmlPageModule(file, body, head, 'StaticPage');
          routes.push({ path: routePath, moduleId: file });
        }
      }
      return routes;
    },
  };
}
