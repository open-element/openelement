/**
 * The old site's static information-architecture pages, generated as direct
 * Beta 3 page modules: `/docs/`, `/blog/`, `/changelog/`, `/contributing/`,
 * `/roadmap/`, `/reference/` and the `/errors/` hub (English + Chinese).
 *
 * Every page renders through the same `renderDocShell` as the documentation
 * and reference pages, so the old header, grouped sidebar, reading column,
 * "On this page" rail and footer stay one implementation. Content is Beta 3
 * truth: three published packages, direct page modules, Oros 0.3.0, and the
 * Beta 3 candidate status (no invented dates or npm claims).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';
import {
  alternateSitePath,
  isZhLang,
  publicUrlPath,
  sectionHref,
  type NavItem,
} from './navigation.ts';
import { pageHead } from './head.ts';
import { renderDocShell, type OutlineItem } from './site-html.ts';
import { siteNavigation } from './site.ts';

const root = fileURLToPath(new URL('./', import.meta.url));
const HTML_PAGE = join(root, 'components/html-page.tsx');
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

function hubHtml(lang: string): string {
  const zh = isZhLang(lang);
  const p = zh ? '/zh' : '';
  const goals = [
    card(
      zh ? '零 JS 文档与内容站' : 'Zero-JS docs and content sites',
      zh
        ? '用 Router + Oros 0.3.0 预渲染 Markdown/MDX，生成静态 HTML、Pagefind 搜索与离线手册。'
        : 'Pre-render Markdown/MDX with Router + Oros 0.3.0 into static HTML, Pagefind search and an offline manual.',
      pageLink(
        zh ? '从快速开始入手' : 'Start with Getting Started',
        p + '/start/getting-started/',
      ) +
        ' · ' +
        pageLink(zh ? '样式与 DSD' : 'Styling and DSD', p + '/guides/styling/'),
    ),
    card(
      zh ? '用 Element 编译原生组件' : 'Compile native components with Element',
      zh
        ? 'TSX 组件经 Element 编译器输出 Custom Elements 与声明式 Shadow DOM；signals 负责局部状态。'
        : 'Element compiles TSX into Custom Elements and Declarative Shadow DOM; signals own local state.',
      pageLink(zh ? '组件模型' : 'Component model', p + '/core/components/') +
        ' · ' +
        pageLink(zh ? '路由与数据' : 'Routing and data', p + '/core/routing/'),
    ),
    card(
      zh ? 'Lit DSD 与原生表单' : 'Lit DSD and native forms',
      zh
        ? 'Router 的 Lit 适配器为既有 Lit 组件提供 DSD 服务端渲染；表单在无 JavaScript 时仍可原生提交。'
        : 'Router’s Lit adapter server-renders existing Lit components as DSD; forms still submit natively without JavaScript.',
      pageLink(zh ? '表单' : 'Forms', p + '/guides/forms/') +
        ' · ' +
        pageLink(zh ? '安全' : 'Security', p + '/guides/security/'),
    ),
  ].join('');
  const groups = [
    {
      id: 'router',
      title: zh ? 'Router' : 'Router',
      items: [
        [zh ? '快速开始' : 'Getting started', p + '/start/getting-started/'],
        [zh ? '教程' : 'Tutorial', p + '/start/tutorial/'],
        [zh ? '路由与数据' : 'Routing and data', p + '/core/routing/'],
        [zh ? '表单' : 'Forms', p + '/guides/forms/'],
        [zh ? '安全' : 'Security', p + '/guides/security/'],
        [zh ? '从 Beta 2 迁移' : 'Migration from Beta 2', p + '/guides/migration/'],
      ],
    },
    {
      id: 'element',
      title: 'Element',
      items: [
        [zh ? '组件' : 'Components', p + '/core/components/'],
        [zh ? '样式与 DSD' : 'Styling and DSD', p + '/guides/styling/'],
        [zh ? 'Element API' : 'Element API', p + '/reference/element/'],
      ],
    },
    {
      id: 'oros-lit',
      title: zh ? 'Oros 与 Lit' : 'Oros and Lit',
      items: [
        [zh ? 'Oros 0.3.0 变更' : 'Oros 0.3.0 changelog', REPO + '/blob/main/oros/CHANGELOG.md'],
        [zh ? '样式与 DSD' : 'Styling and DSD', p + '/guides/styling/'],
        [zh ? '安全' : 'Security', p + '/guides/security/'],
      ],
    },
    {
      id: 'reference',
      title: zh ? '参考' : 'Reference',
      items: [
        [zh ? 'API 参考' : 'API Reference', p + '/reference/'],
        [zh ? 'Router API' : 'Router API', p + '/reference/router/'],
        [zh ? '错误代码' : 'Error Codes', p + '/errors/'],
      ],
    },
    {
      id: 'project',
      title: zh ? '项目' : 'Project',
      items: [
        [zh ? '博客' : 'Blog', p + '/blog/'],
        [zh ? '更新日志' : 'Changelog', p + '/changelog/'],
        [zh ? '贡献指南' : 'Contributing', p + '/contributing/'],
        [zh ? '路线图' : 'Roadmap', p + '/roadmap/'],
        [zh ? 'Agent 契约' : 'Agent contract', REPO + '/blob/main/docs/agent-contract.md'],
        [zh ? '离线 Agent 索引' : 'Agent index (llms.txt)', '/llms.txt'],
      ],
    },
  ]
    .map(
      (group) =>
        '<section class="mb-8" id="' +
        group.id +
        '"><h2 class="' +
        H2 +
        ' mb-3">' +
        group.title +
        '</h2><ul class="m-0 grid list-none grid-cols-1 gap-x-8 gap-y-1 p-0 sm:grid-cols-2">' +
        group.items
          .map(
            ([label, href]) =>
              '<li class="border-b border-border py-2"><a class="' +
              LINK +
              '" href="' +
              href +
              '">' +
              label +
              '</a></li>',
          )
          .join('') +
        '</ul></section>',
    )
    .join('');
  return (
    '<section id="start-here"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '从这里开始' : 'Start here') +
    '</h2><div class="grid grid-cols-1 gap-4 sm:grid-cols-3">' +
    card(
      zh ? '1. 快速开始' : '1. Getting started',
      zh ? '用三条命令创建并运行第一个应用。' : 'Create and run your first app in three commands.',
      pageLink(zh ? '打开快速开始' : 'Open Getting Started', p + '/start/getting-started/'),
    ) +
    card(
      zh ? '2. 教程' : '2. Tutorial',
      zh
        ? '渲染页面、加载数据，并了解直接页面模块。'
        : 'Render a page, load data and meet direct page modules.',
      pageLink(zh ? '打开教程' : 'Open the tutorial', p + '/start/tutorial/'),
    ) +
    card(
      zh ? '3. 核心概念' : '3. Core concepts',
      zh
        ? '组件、路由与留在浏览器里的渲染模型。'
        : 'Components, routing and the rendering model that stays in the browser.',
      pageLink(zh ? '打开核心概念' : 'Open Core', p + '/core/components/'),
    ) +
    '</div></section>' +
    '<section id="choose-by-goal" class="mt-12"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '按目标选择' : 'Choose by goal') +
    '</h2><div class="grid grid-cols-1 gap-4 lg:grid-cols-3">' +
    goals +
    '</div></section><div class="mt-12">' +
    groups +
    '</div>'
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
      ? '一次站点重建记录：旧版的信息架构与视觉语言，如何与 Beta 3 的直接页面、Element/Lit 和 Oros 0.3.0 栈结合。'
      : 'How the old site’s information architecture and visual world meet the Beta 3 stack: direct pages, Element/Lit and Oros 0.3.0.') +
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
    '<section id="beta-3"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '1.0.0-beta.3 · 本地候选版' : '1.0.0-beta.3 · local candidate') +
    '</h2><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '1.0.0-beta.3 是当前源码版本（sourceVersion），尚未发布到 npm。构建与开发使用 Node.js 22.12 或更高版本。'
      : '1.0.0-beta.3 is the current source version (`sourceVersion`) and is not yet published to npm. Builds and local development require Node.js 22.12 or newer.') +
    '</p><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '<strong>三包发布闭包</strong>：npm 发布线为 <code>@openelement/element</code>、<code>@openelement/router</code> 与 <code>@openelement/create</code>；compiler 与 protocol 为 workspace 私有包并内联进 Element；<code>@openelement/ui</code> 不再发布新版本。'
      : '<strong>Three-package publish closure</strong>: the npm release line is <code>@openelement/element</code>, <code>@openelement/router</code> and <code>@openelement/create</code>; compiler and protocol remain workspace-private and are inlined into Element; <code>@openelement/ui</code> stops publishing.') +
    '</li><li>' +
    (zh
      ? '<strong>直接页面模块</strong>：页面默认导出函数，并通过具名 <code>head</code>、<code>render</code>、<code>loader</code>、<code>action</code>、<code>actions</code>、<code>staticPaths</code>、<code>middleware</code> 导出声明能力。'
      : '<strong>Direct page modules</strong>: pages default-export a function and declare <code>head</code>, <code>render</code>, <code>loader</code>, <code>action</code>, <code>actions</code>, <code>staticPaths</code> and <code>middleware</code> as named exports.') +
    '</li><li>' +
    (zh
      ? '<strong>移除旧 API</strong>：<code>definePage</code>、<code>defineIslandConfig</code>、<code>defineConfig</code> 与 <code>openPipeline</code> 已移除，没有兼容垫片；岛文件位于 <code>app/components</code>。'
      : '<strong>Removed APIs</strong>: <code>definePage</code>, <code>defineIslandConfig</code>, <code>defineConfig</code> and <code>openPipeline</code> are removed with no compatibility shims; islands live in <code>app/components</code>.') +
    '</li><li>' +
    (zh
      ? '<strong>Oros 0.3.0</strong>：内容管线与离线手册生成器，支持站点自有的主题与模板；本站的文档、参考与首页指标由同一次生产构建生成。'
      : '<strong>Oros 0.3.0</strong>: content pipeline and offline manual generator with site-owned themes and templates; this site’s docs, reference and homepage metrics come from the same production build.') +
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
    pageLink('Oros 0.3.0', REPO + '/blob/main/oros/CHANGELOG.md') +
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
      ? '站点改动：编辑 <code>www/beta3</code> 与 <code>www/content</code>，然后运行 <code>pnpm exec vp run site:build</code>、<code>@openelement/www</code> 测试任务与 <code>pnpm --filter @openelement/www run e2e:chromium</code>。'
      : 'Website changes: edit <code>www/beta3</code> and shared content in <code>www/content</code>, then run <code>pnpm exec vp run site:build</code>, the <code>@openelement/www</code> test task and <code>pnpm --filter @openelement/www run e2e:chromium</code>.') +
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
        ? '文档示例来自可运行源码；发现不一致时直接更新对应的 <code>www/content</code> 或 <code>www/beta3/content</code>。'
        : 'Docs examples come from runnable sources; update the matching <code>www/content</code> or <code>www/beta3/content</code> when they drift.',
      pageLink(zh ? '查看文档首页' : 'Open Documentation', (zh ? '/zh' : '') + '/docs/'),
    ) +
    '</div></section>'
  );
}

function roadmapHtml(lang: string): string {
  const zh = isZhLang(lang);
  return (
    '<section id="current-work"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '当前工作' : 'Current work') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '<strong>1.0.0-beta.3 候选版</strong>：源码已推进到三包发布闭包（element、router、create），等待发布授权；npm registry 目前仍以 1.0.0-beta.2 为 latest/beta。'
      : '<strong>1.0.0-beta.3 candidate</strong>: the source has moved to the three-package closure (element, router, create) and awaits release authorization; the npm registry still serves 1.0.0-beta.2 as latest/beta.') +
    '</li><li>' +
    (zh
      ? '<strong>站点重建</strong>：官网恢复旧版信息架构与视觉语言，同时运行在 Beta 3 的直接页面、Oros 0.3.0、Tailwind v4 + Basecoat 与 Element/Lit 岛上。'
      : '<strong>Site rebuild</strong>: the official site restores the old information architecture and visual world on Beta 3 direct pages, Oros 0.3.0, Tailwind v4 + Basecoat and the Element/Lit islands.') +
    '</li><li>' +
    (zh
      ? '<strong>发布门禁</strong>：发布需要精确候选 SHA 的完整 CI 资格、独立验证与维护者明确批准；本地通过不构成发布授权。'
      : '<strong>Release gate</strong>: publishing requires full CI qualification on the exact candidate SHA, independent verification and explicit maintainer approval; a local pass does not authorize a release.') +
    '</li></ul><p class="mt-4 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? '下一发布列车尚未排期（release-state.json 中 nextPlannedTrain 为 “not scheduled”）。本页不承诺日期。'
      : 'The next release train is not scheduled (`nextPlannedTrain` is “not scheduled” in `release-state.json`). This page does not promise dates.') +
    '</p></section><section id="in-product" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '范围内' : 'In product') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '浏览器原生标准：Custom Elements、Declarative Shadow DOM、原生表单与 Fetch/WinterCG 处理器。'
      : 'Browser-native standards: Custom Elements, Declarative Shadow DOM, native forms and Fetch/WinterCG handlers.') +
    '</li><li>' +
    (zh
      ? '三包发布线：<code>@openelement/element</code>、<code>@openelement/router</code>、<code>@openelement/create</code>。'
      : 'Three-package publish line: <code>@openelement/element</code>, <code>@openelement/router</code>, <code>@openelement/create</code>.') +
    '</li><li>' +
    (zh
      ? '可选的 Lit DSD 通道与 Oros 0.3.0 内容管线（独立版本）。'
      : 'Optional Lit DSD lane and the independently versioned Oros 0.3.0 content pipeline.') +
    '</li></ul></section><section id="out-of-scope" class="mt-10"><h2 class="' +
    H2 +
    ' mb-3">' +
    (zh ? '当前不在范围内' : 'Out of current scope') +
    '</h2><ul class="max-w-[70ch] text-[15px] leading-relaxed"><li>' +
    (zh
      ? '从本发布线继续发布 <code>@openelement/ui</code>；compiler 与 protocol 保持 workspace 私有。'
      : 'Publishing new <code>@openelement/ui</code> versions from this line; compiler and protocol stay workspace-private.') +
    '</li><li>' +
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
      ? 'Beta 3 发布三个包：<code>@openelement/element</code>、<code>@openelement/router</code> 与 <code>@openelement/create</code>。compiler 与 protocol 是 workspace 私有源码包，内联进 Element 的 JavaScript 与类型声明；<code>@openelement/ui</code> 不再发布新版本。'
      : 'Beta 3 publishes three packages: <code>@openelement/element</code>, <code>@openelement/router</code> and <code>@openelement/create</code>. Compiler and protocol are workspace-private source packages inlined into Element’s JavaScript and declarations; <code>@openelement/ui</code> stops publishing new versions.') +
    '</p><p class="max-w-[70ch] text-[15px] leading-relaxed">' +
    (zh
      ? '参考页覆盖 Element 与 Router 的公开入口，包括 <code>element/css-modules</code>、<code>jsx-runtime</code>、<code>jsx-dev-runtime</code>、<code>router/lit</code>、<code>router/lit/hydrate</code>、<code>router/hono</code> 与 <code>router/vite/http</code>。Oros 0.3.0 作为独立版本发布的内容管线，其变更记录在 <a class="' +
        LINK +
        '" href="' +
        REPO +
        '/blob/main/oros/CHANGELOG.md">oros/CHANGELOG.md</a>。'
      : 'The reference covers Element’s and Router’s public entries, including <code>element/css-modules</code>, <code>jsx-runtime</code>, <code>jsx-dev-runtime</code>, <code>router/lit</code>, <code>router/lit/hydrate</code>, <code>router/hono</code> and <code>router/vite/http</code>. Oros 0.3.0 is the independently versioned content pipeline; its changes live in <a class="' +
        LINK +
        '" href="' +
        REPO +
        '/blob/main/oros/CHANGELOG.md">oros/CHANGELOG.md</a>.') +
    '</p></section>'
  );
}

function errorGroup(code: string): string {
  const match = /^OE[-_]([A-Z]+)/.exec(code);
  return match ? 'OE-' + match[1] : code.split('_')[0] || 'Other';
}

function errorsHubHtml(lang: string): string {
  const zh = isZhLang(lang);
  const codes = [...new Set([...elementErrors, ...routerErrors])].sort();
  const groups = new Map<string, string[]>();
  for (const code of codes) {
    const key = errorGroup(code);
    const list = groups.get(key) ?? [];
    list.push(code);
    groups.set(key, list);
  }
  const sections = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([key, list]) =>
        '<section class="mb-7"><h2 class="mb-3 border-b border-border pb-2 font-mono text-base font-semibold">' +
        key +
        '</h2><ul class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1 p-0">' +
        list
          .map(
            (code) =>
              '<li class="border-b border-dashed border-border py-1.5"><code class="font-mono text-[13px]">' +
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
    route: '/docs',
    title: { en: 'Documentation', zh: '文档' },
    description: {
      en: 'openElement documentation: start here, choose by goal, and browse Router, Element, Oros/Lit, reference and project pages.',
      zh: 'openElement 文档首页：从这里开始、按目标选择，以及 Router、Element、Oros/Lit、参考与项目入口。',
    },
    lede: {
      en: 'Build your first application, learn how it renders, or look up a supported API.',
      zh: '构建第一个应用，了解渲染模型，或查阅公开 API。',
    },
    sectionLabel: { en: 'Docs', zh: '文档' },
    html: { en: hubHtml('en'), zh: hubHtml('zh') },
    outline: [
      { id: 'start-here', label: 'Start here', level: 2 },
      { id: 'choose-by-goal', label: 'Choose by goal', level: 2 },
      { id: 'router', label: 'Router', level: 2 },
      { id: 'element', label: 'Element', level: 2 },
      { id: 'oros-lit', label: 'Oros and Lit', level: 2 },
      { id: 'reference', label: 'Reference', level: 2 },
      { id: 'project', label: 'Project', level: 2 },
    ],
  },
  {
    route: '/blog',
    title: { en: 'Blog', zh: '博客' },
    description: {
      en: 'Notes on the openElement Beta 3 rebuild and the site’s old information architecture.',
      zh: 'openElement Beta 3 重建与旧版站点信息架构的记录。',
    },
    lede: {
      en: 'Notes on the Beta 3 rebuild and the openElement site.',
      zh: '关于 Beta 3 重建与 openElement 站点的记录。',
    },
    sectionLabel: { en: 'Blog', zh: '博客' },
    html: { en: blogHtml('en'), zh: blogHtml('zh') },
    outline: [],
  },
  {
    route: '/changelog',
    title: { en: 'Changelog', zh: '更新日志' },
    description: {
      en: 'What changed in openElement 1.0.0-beta.3: the three-package closure, direct page modules, removed APIs and Oros 0.3.0.',
      zh: 'openElement 1.0.0-beta.3 的变化：三包发布闭包、直接页面模块、移除的 API 与 Oros 0.3.0。',
    },
    lede: {
      en: 'The Beta 3 candidate changes, kept in the same source tree as the release notes.',
      zh: 'Beta 3 候选版的变化，与发行说明位于同一源码树。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    html: { en: changelogHtml('en'), zh: changelogHtml('zh') },
    outline: [{ id: 'beta-3', label: '1.0.0-beta.3', level: 2 }],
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
      en: 'openElement Beta 3 status: what is delivered, what awaits release authorization, and what is out of scope. No promised dates.',
      zh: 'openElement Beta 3 状态：已交付、等待发布授权与当前不在范围内的内容。不承诺日期。',
    },
    lede: {
      en: 'Current work and future milestones, limited to what the release state and repository can prove.',
      zh: '当前工作与后续里程碑，只写 release state 与仓库能够证明的事实。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    html: { en: roadmapHtml('en'), zh: roadmapHtml('zh') },
    outline: [
      { id: 'current-work', label: 'Current work', level: 2 },
      { id: 'in-product', label: 'In product', level: 2 },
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
      en: 'Look up import paths, signatures and error codes for the Beta 3 public surface.',
      zh: '查阅 Beta 3 公开表面的导入路径、类型签名与错误代码。',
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

function moduleSpecifier(fromFile: string, toFile: string): string {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/');
  return path.startsWith('.') ? path : './' + path;
}

function navGroups(lang: string): { group: string; items: NavItem[] }[] {
  const groups = new Map<string, NavItem[]>();
  for (const item of siteNavigation()[lang] ?? []) {
    // Blog lives in the header and footer; the old docs sidebar has no BLOG
    // group (the article still uses `group: Blog` for its breadcrumb section).
    if (item.group === 'Blog' || item.group === '博客') continue;
    const list = groups.get(item.group) ?? [];
    list.push({ group: item.group, label: item.label, href: item.href });
    groups.set(item.group, list);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

function writeModule(
  moduleId: string,
  data: Record<string, unknown>,
  head: unknown,
): Promise<void> {
  const { body } = data as { body: string };
  const source = [
    "import { trustedHtml } from '@openelement/element';",
    'import HtmlPage from ' + JSON.stringify(moduleSpecifier(moduleId, HTML_PAGE)) + ';',
    'export const head = ' + JSON.stringify(head) + ';',
    'export default function StaticPage() {',
    '  const props = { body: trustedHtml(' + JSON.stringify(body) + ') };',
    '  return <HtmlPage {...props} />;',
    '}',
    '',
  ].join('\n');
  return readFile(moduleId, 'utf8')
    .then((previous) => (previous === source ? undefined : writeFile(moduleId, source)))
    .catch(() => writeFile(moduleId, source));
}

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
            'current-work': '当前工作',
            'in-product': '范围内',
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
            metaLine: zh
              ? '适用于 1.0.0-beta.3 · 仓库基线'
              : 'Applies to 1.0.0-beta.3 · repository baseline',
            sectionLabel: page.sectionLabel[zh ? 'zh' : 'en'],
            sectionHref: sectionHref('/docs/', lang),
            navGroups: groups,
            html: page.html[zh ? 'zh' : 'en'],
            outline,
          });
          const head = pageHead({ title, lang, description, path });
          const name = page.route.replace(/^\//, '').replaceAll('/', '-');
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeModule(file, { body }, head);
          routes.push({ path: routePath, moduleId: file });
        }
      }
      return routes;
    },
  };
}
