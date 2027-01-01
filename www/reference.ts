import ts from 'typescript';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import {
  alternateSitePath,
  editPageHref,
  headerNavItems,
  isZhLang,
  publicUrlPath,
  railItems,
  sectionHref,
  type OutlineItem,
} from './navigation.ts';
import { pageHead } from './head.ts';
import { escapeHtml } from './escape-html.ts';
import { SITE_RELEASE } from './releases.ts';
import { allErrorCodes } from './error-codes.ts';
import { ZH_SYMBOL_DESCRIPTIONS } from './reference-zh.ts';
import {
  moduleSpecifier,
  navGroups,
  propsSource,
  SITE_HTML,
  writeServerPageModule,
} from './site-module.ts';

const rootUrl = new URL('./', import.meta.url);
const rootNames: Record<string, Set<string>> = {
  '@openelement/element': new Set([
    'signal',
    'computed',
    'effect',
    'batch',
    'untrack',
    'Signal',
    'ReadonlySignal',
    'WritableSignal',
    'onConnect',
    'onDispose',
    'onError',
    'onPropertyChange',
    'emit',
    'EmitOptions',
    'ref',
    'useHost',
    'useFormInternals',
    'LifecycleEnv',
    'createContext',
    'provideContext',
    'useContext',
    'attachContextProvider',
    'Context',
    'defineElement',
    'DefinedElementComponent',
    'DefineElementOptions',
    'ElementPropertyOption',
    'RootMode',
    'trustedHtml',
    'TrustedHtml',
    'setErrorTelemetryHook',
    'OpenElementError',
    'formatError',
    'reportError',
    'errorCodes',
    'RuntimeErrorEvent',
    'ErrorTelemetryHook',
    'RenderError',
  ]),
};

interface SymbolRecord {
  name: string;
  signature: string;
  description: string;
}
interface EntryRecord {
  entry: string;
  symbols: SymbolRecord[];
}

interface LocalizedText {
  readonly en: string;
  readonly zh: string;
}

interface ReferenceTopic {
  readonly id: string;
  readonly title: LocalizedText;
  readonly intro: LocalizedText;
  readonly snippet: string;
  readonly guides: readonly string[];
}

const ELEMENT_TOPICS: readonly ReferenceTopic[] = [
  {
    id: 'reactivity',
    title: { en: 'Reactivity & Signals', zh: '响应式与 Signal' },
    intro: {
      en: 'Writable signals, derived computed values, effects and transactional batch/untrack helpers. Template reads compile to individual update points instead of re-running the component.',
      zh: '可写 signal、派生的 computed 值、effect，以及事务性的 batch/untrack 辅助函数。模板读取会编译成独立更新点，而不是重新执行整个组件。',
    },
    snippet: `import { computed, effect, signal } from '@openelement/element';

export default function Counter() {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  effect(() => console.log('count', count.value));
  return (
    <button type="button" onClick={() => count.value++}>
      {count.value} × 2 = {doubled.value}
    </button>
  );
}`,
    guides: ['/core/components/'],
  },
  {
    id: 'lifecycle',
    title: { en: 'Lifecycle & DOM', zh: '生命周期与 DOM' },
    intro: {
      en: 'Connection-scoped lifecycle hooks, the per-element error boundary, stable DOM `ref` handles, `useHost()` and the compiler-erased `emit()` intrinsic.',
      zh: '跟随连接期的生命周期钩子、单元素错误边界、稳定的 DOM `ref` 句柄、`useHost()` 与编译器擦除的 `emit()` intrinsic。',
    },
    snippet: `import { emit, onConnect, onDispose, ref, useHost } from '@openelement/element';

export default function DraftRecorder() {
  const input = ref<HTMLInputElement>();
  const host = useHost();
  onConnect(() => {
    host.dataset.ready = 'true';
    return () => delete host.dataset.ready;
  });
  onDispose(() => host.removeAttribute('data-ready'));
  return (
    <>
      <input ref={input} aria-label="Note" />
      <button
        type="button"
        onClick={() => emit('save', { text: input.current?.value ?? '' })}
      >
        Save
      </button>
    </>
  );
}`,
    guides: ['/core/components/'],
  },
  {
    id: 'context-forms',
    title: { en: 'Context & Forms', zh: '上下文与表单' },
    intro: {
      en: 'Community Context Protocol (`context-request`) tokens with provider/consumer intrinsics, the imperative provider bridge, and `useFormInternals()` for form-associated elements.',
      zh: '基于 Community Context Protocol（`context-request`）的上下文 token、提供方/消费方 intrinsic、命令式提供方桥接，以及用于表单关联元素的 `useFormInternals()`。',
    },
    snippet: `import {
  createContext,
  provideContext,
  signal,
  useContext,
  useFormInternals,
} from '@openelement/element';

const ThemeContext = createContext(Symbol('theme'), 'light');

function ThemeProvider({ theme = 'light' }: { theme?: string }) {
  provideContext(ThemeContext, () => theme);
  return (
    <template shadowrootmode="open">
      <slot />
    </template>
  );
}

function ThemePill() {
  const theme = useContext(ThemeContext);
  return <span>{theme.value}</span>;
}

export default function FormStepper() {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          qty.value += 1;
          internals.setFormValue(String(qty.value));
        }}
      >
        {qty.value}
      </button>
      <ThemeProvider theme="dark"><ThemePill /></ThemeProvider>
    </template>
  );
}`,
    guides: ['/core/components/', '/guides/forms/'],
  },
  {
    id: 'html',
    title: { en: 'HTML & Security', zh: 'HTML 与安全' },
    intro: {
      en: 'The explicit `trustedHtml()` sink, server HTML helpers, JSX runtime typings, CSS module typing and the shared error telemetry/error class surface.',
      zh: '显式的 `trustedHtml()` 接收点、服务端 HTML 辅助函数、JSX 运行时类型、CSS 模块类型，以及共享的错误遥测与错误类接口。',
    },
    snippet: `import { trustedHtml } from '@openelement/element';

// Only wrap HTML that was reviewed or sanitized at your trust boundary.
const reviewed = trustedHtml('<strong>Reviewed</strong>');

export default function ReviewedNote() {
  return <p innerHTML={reviewed} trustedHtml></p>;
}`,
    guides: ['/guides/security/', '/guides/styling/'],
  },
  {
    id: 'layer2',
    title: { en: 'Layer-2 Package Escape Hatch', zh: 'Layer-2 包逃生舱' },
    intro: {
      en: '`defineElement()` and the package/build entries are the Layer-2 escape hatch for publishable npm component packages and explicit tag overrides — never required in application code. Published live modules must declare their public `tag` and use ESM CSS imports.',
      zh: '`defineElement()` 与包/构建入口是 Layer-2 逃生舱，只用于可发布的 npm 组件包和显式标签覆盖，应用代码不需要它。发布的 live 模块必须声明公开 `tag`，并用 ESM 导入样式。',
    },
    snippet: `import { defineElement, signal, useFormInternals } from '@openelement/element';
import './stepper.css';

function AcmeStepper() {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          qty.value += 1;
          internals.setFormValue(String(qty.value));
        }}
      >
        {qty.value}
      </button>
    </template>
  );
}

// Required for published component packages; explicit tag override in apps.
export default defineElement(AcmeStepper, { tag: 'acme-stepper' });`,
    guides: ['/guides/interop/', '/core/components/'],
  },
];

const ROUTER_TOPICS: readonly ReferenceTopic[] = [
  {
    id: 'config',
    title: { en: 'Configuration & Plugins', zh: '配置与插件' },
    intro: {
      en: 'The single `openElement()` Vite plugin entry, framework options, adapters, build ledger, i18n, Tailwind and explicit HTTP app configuration.',
      zh: '唯一的 `openElement()` Vite 插件入口、框架选项、适配器、构建账本、i18n、Tailwind 与显式 HTTP 应用配置。',
    },
    snippet: `// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: { title: 'My app', favicon: '/favicon.svg' },
    }),
  ],
});`,
    guides: ['/guides/cli-and-config/'],
  },
  {
    id: 'routing',
    title: { en: 'Routing & Navigation', zh: '路由与导航' },
    intro: {
      en: 'File-route page contracts, loaders, `PageHead`, request contexts, the shared URLPattern matcher and client navigation.',
      zh: '文件路由页面契约、loader、`PageHead`、请求上下文、共享 URLPattern 匹配器与客户端导航。',
    },
    snippet: `// app/routes/posts/[id].tsx
import type { LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export function loader({ params }: LoaderContext) {
  return { id: params.id };
}
export default function Post({ data }: PageProps<typeof loader>) {
  return <main><h1>Post {data.id}</h1></main>;
}`,
    guides: ['/core/routing/'],
  },
  {
    id: 'forms',
    title: { en: 'Forms & Middleware', zh: '表单与中间件' },
    intro: {
      en: 'Progressive `<Form>` enhancement, action results (`fail`/`redirect`/`notFound`), WinterCG route middleware, security headers, CSP, CORS and CSRF origin policy.',
      zh: '渐进增强的 `<Form>`、action 结果（`fail`/`redirect`/`notFound`）、WinterCG 路由中间件、安全响应头、CSP、CORS 与 CSRF 来源策略。',
    },
    snippet: `// app/routes/guestbook.tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext } from '@openelement/router';

export const render = 'dynamic';
export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: 'Write a note first' });
  return redirect('/guestbook', 303);
}
export default function Guestbook() {
  return (
    <Form method="post">
      <input name="note" aria-label="Note" />
      <button type="submit">Submit</button>
    </Form>
  );
}`,
    guides: ['/guides/forms/', '/guides/security/'],
  },
  {
    id: 'ssr',
    title: { en: 'SSR & Adapters (Lit)', zh: 'SSR 与适配器（Lit）' },
    intro: {
      en: 'Optional Lit/Web Awesome Declarative Shadow DOM SSR, lazy hydration with `LitContextController`, and host adapters for Hono and WinterCG entries.',
      zh: '可选的 Lit/Web Awesome 声明式 Shadow DOM SSR、基于 `LitContextController` 的延迟水合，以及 Hono 与 WinterCG 入口的宿主适配器。',
    },
    snippet: `import { LitElement, html } from 'lit';
import { createContext } from '@openelement/element';
import { LitContextController } from '@openelement/router/lit/hydrate';

export const ThemeContext = createContext(Symbol('theme'), 'light');

export class ThemePill extends LitElement {
  readonly theme = new LitContextController(this, ThemeContext, { fallback: 'light' });
  render() {
    return html\`<span>\${this.theme.value}</span>\`;
  }
}
// Server DSD: renderLitSsr(html\`<theme-pill></theme-pill>\`);
// Client release: hydrateLitElements('theme-pill');`,
    guides: ['/guides/interop/', '/guides/deployment/'],
  },
  {
    id: 'cli',
    title: { en: 'CLI & Diagnostics', zh: 'CLI 与诊断' },
    intro: {
      en: 'Agent-first CLI commands (`oe explain`, `oe doctor`, `oe cem`, `oe migrate beta4`) and the Router error-code catalog.',
      zh: '面向 Agent 的 CLI 命令（`oe explain`、`oe doctor`、`oe cem`、`oe migrate beta4`）与 Router 错误代码目录。',
    },
    snippet: `oe explain app/components/my-counter.tsx --json
oe doctor --strict
oe cem --out custom-elements.json
oe migrate beta4 --dry-run`,
    guides: ['/guides/cli-and-config/', '/errors/'],
  },
];

const GUIDE_LABELS: Readonly<Record<string, LocalizedText>> = {
  '/core/components/': { en: 'Components guide', zh: '组件指南' },
  '/core/routing/': { en: 'Routing guide', zh: '路由指南' },
  '/guides/forms/': { en: 'Forms guide', zh: '表单指南' },
  '/guides/security/': { en: 'Security guide', zh: '安全指南' },
  '/guides/styling/': { en: 'Styling and DSD guide', zh: '样式与 DSD 指南' },
  '/guides/interop/': { en: 'Interop guide', zh: 'Lit 与独立互操作指南' },
  '/guides/cli-and-config/': { en: 'CLI and configuration guide', zh: 'CLI 与配置指南' },
  '/guides/deployment/': { en: 'Deployment guide', zh: '部署指南' },
  '/errors/': { en: 'Error guide', zh: '错误排查指南' },
};

const ELEMENT_TOPIC_BY_SYMBOL: Readonly<Record<string, string>> = {
  signal: 'reactivity',
  computed: 'reactivity',
  effect: 'reactivity',
  batch: 'reactivity',
  untrack: 'reactivity',
  Signal: 'reactivity',
  ReadonlySignal: 'reactivity',
  WritableSignal: 'reactivity',
  onConnect: 'lifecycle',
  onDispose: 'lifecycle',
  onError: 'lifecycle',
  onPropertyChange: 'lifecycle',
  emit: 'lifecycle',
  EmitOptions: 'lifecycle',
  ref: 'lifecycle',
  useHost: 'lifecycle',
  LifecycleEnv: 'lifecycle',
  createContext: 'context-forms',
  provideContext: 'context-forms',
  useContext: 'context-forms',
  attachContextProvider: 'context-forms',
  Context: 'context-forms',
  useFormInternals: 'context-forms',
  trustedHtml: 'html',
  TrustedHtml: 'html',
  setErrorTelemetryHook: 'html',
  OpenElementError: 'html',
  formatError: 'html',
  reportError: 'html',
  errorCodes: 'html',
  RuntimeErrorEvent: 'html',
  ErrorTelemetryHook: 'html',
  RenderError: 'html',
  defineElement: 'layer2',
  DefinedElementComponent: 'layer2',
  DefineElementOptions: 'layer2',
  ElementPropertyOption: 'layer2',
  RootMode: 'layer2',
};

const ROUTER_TOPIC_BY_ENTRY: Readonly<Record<string, string>> = {
  '@openelement/router/client': 'routing',
  '@openelement/router/vite': 'config',
  '@openelement/router/vite/http': 'config',
  '@openelement/router/lit': 'ssr',
  '@openelement/router/lit/hydrate': 'ssr',
  '@openelement/router/hono': 'ssr',
  '@openelement/router/middleware': 'forms',
};

const ROUTER_TOPIC_BY_SYMBOL: Readonly<Record<string, string>> = {
  OpenElementBuildConfig: 'config',
  OpenElementDirsConfig: 'config',
  OpenElementHeadConfig: 'config',
  OpenElementHeadScript: 'config',
  OpenElementI18nConfig: 'config',
  IslandConfig: 'config',
  IslandDeliveryStrategy: 'config',
  IslandPropertyConfig: 'config',
  Loader: 'routing',
  LoaderContext: 'routing',
  LoaderData: 'routing',
  PageProps: 'routing',
  PageHead: 'routing',
  ErrorBoundaryProps: 'routing',
  StructuredDataEntry: 'routing',
  JsonValue: 'routing',
  RouteRequestContext: 'routing',
  ServerRouteContext: 'routing',
  ServerRouteMetadata: 'routing',
  createRequestContext: 'routing',
  CreateRequestContextOptions: 'routing',
  OpenElementRequestContext: 'routing',
  redirect: 'routing',
  notFound: 'routing',
  json: 'routing',
  OpenElementRedirect: 'routing',
  OpenElementNotFound: 'routing',
  isOpenElementRedirect: 'routing',
  isOpenElementNotFound: 'routing',
  Action: 'forms',
  ACTION_FETCH_HEADER: 'forms',
  ActionContext: 'forms',
  ActionData: 'forms',
  ActionFailure: 'forms',
  ActionOutcome: 'forms',
  ActionResult: 'forms',
  classifyActionResult: 'forms',
  fail: 'forms',
  Form: 'forms',
  FormProps: 'forms',
  isActionFailure: 'forms',
  OpenElementActionFailure: 'forms',
  PROBLEM_JSON_MEDIA_TYPE: 'forms',
  ProblemDetails: 'forms',
  errorCodes: 'cli',
};

const ROUTER_HTTP_ROUTING = new Set([
  'URLPatternRouter',
  'URLPatternConstructor',
  'RouteRecord',
  'RouteMatch',
  'RouteResolution',
  'RouteOptions',
  'RoutePattern',
  'RoutePatternComponents',
  'RoutePatternComponentResult',
  'RoutePatternResult',
  'normalizeRoutePatternForURLPattern',
]);

function readReference(): EntryRecord[] {
  const file = fileURLToPath(new URL('./reference-entry.ts', rootUrl));
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw Error('Reference entry is missing');
  const records: EntryRecord[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const entry = statement.moduleSpecifier.text;
    const module = checker.getSymbolAtLocation(statement.moduleSpecifier);
    if (!module) throw Error('Cannot resolve public entry ' + entry);
    const symbols = checker
      .getExportsOfModule(module)
      .flatMap((symbol) => {
        const name = symbol.name;
        if (name === 'default' || (rootNames[entry] && !rootNames[entry].has(name))) return [];
        const actual =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const declaration = actual.valueDeclaration ?? actual.declarations?.[0];
        if (!declaration) return [];
        const type = checker.getTypeOfSymbolAtLocation(actual, declaration);
        const signature = checker
          .typeToString(type, declaration, ts.TypeFormatFlags.NoTruncation)
          .slice(0, 700);
        const description = ts.displayPartsToString(actual.getDocumentationComment(checker));
        return [{ name, signature, description }];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    records.push({ entry, symbols });
  }
  // `element/css-modules` is a types-only entry (an ambient `*.css` module
  // declaration), so it has no runtime module for the type checker to import.
  // Record it explicitly so the reference lists every public entry point.
  records.push({
    entry: '@openelement/element/css-modules',
    symbols: [
      {
        name: '*.css',
        signature: "declare module '*.css' { const sheet: StyleSheetLike; export default sheet; }",
        description:
          'Ambient CSS-module declaration loaded through tsconfig `types`. The default export is the StyleSheetLike the browser or the SSR shim serves.',
      },
    ],
  });
  return records;
}

/**
 * Trim every leading and trailing occurrence of one character in a single
 * linear scan. A regex such as `/^-+|-+$/g` backtracks quadratically on long
 * runs followed by another character; slug inputs come from public symbol names.
 */
export function trimEdges(value: string, char: string): string {
  const code = char.charCodeAt(0);
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === code) start += 1;
  while (end > start && value.charCodeAt(end - 1) === code) end -= 1;
  return value.slice(start, end);
}

function slug(value: string): string {
  return trimEdges(
    value
      .toLowerCase()
      .replace(/^@openelement\//, '')
      .replace(/[^a-z0-9]+/g, '-'),
    '-',
  );
}

interface ReferenceView {
  html: string;
  outline: OutlineItem[];
}

function pickText(text: LocalizedText, zh: boolean): string {
  return zh ? text.zh : text.en;
}

function localizedGuideHref(href: string, zh: boolean): string {
  if (/^https?:/i.test(href)) return href;
  return (zh ? '/zh' : '') + (href.startsWith('/') ? href : '/' + href);
}

function topicFor(pkg: 'element' | 'router', entry: string, name: string): string {
  if (pkg === 'element') {
    if (entry === '@openelement/element') return ELEMENT_TOPIC_BY_SYMBOL[name] ?? 'layer2';
    if (entry === '@openelement/element/vite' || entry === '@openelement/element/package') {
      return 'layer2';
    }
    return 'html';
  }
  const entryTopic = ROUTER_TOPIC_BY_ENTRY[entry];
  if (entryTopic) return entryTopic;
  if (entry === '@openelement/router/http') {
    return ROUTER_HTTP_ROUTING.has(name) ? 'routing' : 'forms';
  }
  const rootTopic = ROUTER_TOPIC_BY_SYMBOL[name];
  return rootTopic ?? 'cli';
}

function referenceHtml(
  selected: EntryRecord[],
  lang: string,
  pkg: 'element' | 'router',
): ReferenceView {
  const zh = isZhLang(lang);
  const topics = pkg === 'element' ? ELEMENT_TOPICS : ROUTER_TOPICS;
  const packageId = 'api-' + pkg;
  const entries = selected.map(({ entry }) => entry);
  const flat = selected.flatMap(({ entry, symbols }) =>
    symbols.map((symbol) => ({
      entry,
      symbol,
      topic: topicFor(pkg, entry, symbol.name),
    })),
  );
  const outline: OutlineItem[] = topics.map((topic) => ({
    id: packageId + '-' + topic.id,
    label: pickText(topic.title, zh),
    level: 2,
  }));
  const entryList = entries
    .map(
      (entry) =>
        '<code class="rounded-md border border-border bg-[var(--site-code)] px-2 py-0.5 font-mono text-[11px] break-all text-foreground">' +
        escapeHtml(entry) +
        '</code>',
    )
    .join('');
  const jumps = topics
    .map(
      (topic) =>
        '<a class="inline-flex items-center rounded-md border border-border px-2.5 py-1 font-mono text-xs text-foreground no-underline transition-colors hover:bg-muted" href="#' +
        packageId +
        '-' +
        topic.id +
        '">' +
        escapeHtml(pickText(topic.title, zh)) +
        '</a>',
    )
    .join('');
  const ids = new Map<string, number>();
  const dataIds = new Map<string, number>();
  const sections = topics
    .map((topic, topicIndex) => {
      const items = flat.filter((item) => item.topic === topic.id);
      const symbolHtml = items
        .map(({ entry, symbol }, index) => {
          const symbolBase = packageId + '-' + topic.id + '-' + slug(symbol.name);
          const idCount = (ids.get(symbolBase) ?? 0) + 1;
          ids.set(symbolBase, idCount);
          const id = idCount === 1 ? symbolBase : symbolBase + '-' + idCount;
          const dataBase = symbol.name.toLowerCase();
          const dataCount = (dataIds.get(dataBase) ?? 0) + 1;
          dataIds.set(dataBase, dataCount);
          const dataSymbol = dataCount === 1 ? dataBase : dataBase + '-' + dataCount;
          const description = zh
            ? (ZH_SYMBOL_DESCRIPTIONS[entry + '::' + symbol.name] ?? pickText(topic.intro, zh))
            : symbol.description;
          return (
            '<li class="oe-ref-item min-w-0 border-t border-border py-4 first:border-t-0 first:pt-0" data-symbol="' +
            escapeHtml(dataSymbol) +
            '" data-symbol-entry="' +
            escapeHtml(entry) +
            '"><div class="flex flex-wrap items-baseline justify-between gap-2"><h3 class="m-0 scroll-mt-24 font-mono text-sm font-semibold text-foreground" id="' +
            id +
            '">' +
            escapeHtml(symbol.name) +
            '</h3><code class="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] break-all text-muted-foreground">' +
            escapeHtml(entry) +
            '</code></div><pre class="my-1.5 max-w-[70ch] overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--site-code-foreground)]" tabindex="0" role="region" aria-label="' +
            escapeHtml(entry + ' — ' + symbol.name + ' (' + (index + 1) + ')') +
            '"><code>' +
            escapeHtml(symbol.signature) +
            '</code></pre>' +
            (description
              ? '<p class="mt-1.5 max-w-[70ch] text-[13px] leading-relaxed break-words text-muted-foreground">' +
                escapeHtml(description) +
                '</p>'
              : '') +
            '</li>'
          );
        })
        .join('');
      const guides = topic.guides
        .map((href) => {
          const label = pickText(GUIDE_LABELS[href] ?? { en: href, zh: href }, zh);
          return (
            '<a class="text-foreground underline underline-offset-4 hover:decoration-2" href="' +
            escapeHtml(localizedGuideHref(href, zh)) +
            '">' +
            escapeHtml(label) +
            '</a>'
          );
        })
        .join(' · ');
      const title = pickText(topic.title, zh);
      return (
        '<section class="oe-ref-topic mt-12 scroll-mt-24' +
        (topicIndex === 0 ? ' first:mt-0' : '') +
        '" id="' +
        packageId +
        '-' +
        topic.id +
        '" data-ref-topic="' +
        topic.id +
        '" data-ref-entry><h2 class="m-0 mb-2 font-mono text-base font-semibold text-foreground">' +
        escapeHtml(title) +
        '<a class="heading-anchor" href="#' +
        packageId +
        '-' +
        topic.id +
        '" aria-label="' +
        escapeHtml((zh ? '链接到“' : 'Link to “') + title + '”') +
        '"></a></h2><p class="m-0 mb-3 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
        escapeHtml(pickText(topic.intro, zh)) +
        '</p><pre class="m-0 mb-3 max-w-[70ch] overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--site-code-foreground)]" tabindex="0" role="region" aria-label="' +
        escapeHtml((zh ? '用法示例：' : 'Usage example: ') + title) +
        '"><code>' +
        escapeHtml(topic.snippet) +
        '</code></pre><p class="m-0 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-relaxed text-muted-foreground"><span class="font-mono text-[11px] font-bold tracking-[0.1em] uppercase">' +
        (zh ? '查看指南 →' : 'See guide →') +
        '</span> ' +
        guides +
        '</p>' +
        (symbolHtml
          ? '<ul class="oe-reference-list m-0 grid list-none gap-0 p-0">' + symbolHtml + '</ul>'
          : '<p class="text-[15px] leading-relaxed text-muted-foreground">' +
            (zh ? '没有列出公开符号。' : 'No public symbols are listed.') +
            '</p>') +
        '</section>'
      );
    })
    .join('');
  const filter =
    '<div class="oe-ref-filter mb-6 grid gap-1.5" data-ref-filter>' +
    '<label class="text-sm font-semibold text-foreground" for="ref-filter">' +
    (zh ? '查找导出符号' : 'Find an exported symbol') +
    '</label>' +
    '<input class="input h-11 w-full rounded-lg" id="ref-filter" type="search" autocomplete="off" placeholder="' +
    (zh ? '例如 defineElement' : 'e.g. defineElement') +
    '" data-ref-input>' +
    '<p class="oe-ref-status m-0 min-h-4 font-mono text-[11px] text-muted-foreground" role="status" aria-live="polite" data-ref-status></p>' +
    '</div>';
  return {
    html:
      '<div class="oe-reference" id="' +
      packageId +
      '" data-reference>' +
      filter +
      '<p class="oe-ref-entries mb-4 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"><span class="font-mono text-[11px] font-bold tracking-[0.1em] uppercase">' +
      (zh ? '导入路径' : 'Import paths') +
      '</span>' +
      entryList +
      '</p>' +
      '<nav class="oe-ref-jumps mb-8 flex flex-wrap gap-2" aria-label="' +
      (zh ? '主题' : 'Topics') +
      '">' +
      jumps +
      '</nav>' +
      sections +
      '</div>',
    outline,
  };
}

export function siteReference(): OpenElementAdapter {
  let entries: EntryRecord[] = [];
  return {
    name: 'site-reference',
    async virtualRoutes(ctx) {
      entries = readReference();
      const dir = join(ctx.root, '.openElement/site-reference');
      await mkdir(dir, { recursive: true });
      const routes = [];
      for (const lang of ['en', 'zh']) {
        const zh = isZhLang(lang);
        for (const name of ['element', 'router'] as const) {
          const selected = entries.filter(
            ({ entry }) =>
              entry === '@openelement/' + name || entry.startsWith('@openelement/' + name + '/'),
          );
          const title = name === 'element' ? 'Element API' : 'Router API';
          const headTitle = zh ? title + ' 参考' : title;
          const routePath = (lang === 'zh' ? '/zh' : '') + '/reference/' + name;
          const path = publicUrlPath(routePath);
          const groups = navGroups(lang, path);
          const alternate = alternateSitePath(path);
          const lede = zh
            ? `按主题查阅 @openelement/${name} 的公开导入路径、类型签名、可运行示例与指南链接。`
            : `Explore the public @openelement/${name} surface by topic, with import paths, signatures, runnable examples and guide links.`;
          const view = referenceHtml(selected, lang, name);
          const metaLine = zh
            ? `由当前源码生成 · ${SITE_RELEASE}`
            : `Generated from the current source · ${SITE_RELEASE}`;
          const props = propsSource(
            {
              lang,
              path,
              alternate,
              title,
              lede,
              metaLine,
              sectionLabel: zh ? '参考' : 'Reference',
              sectionHref: sectionHref('/reference/element/', lang),
              navGroups: groups,
              headerItems: headerNavItems(lang, path),
              rail: railItems(view.outline, lang),
              showRail: view.outline.length > 0,
              showPager: false,
              editHref: editPageHref('www/reference.ts'),
            },
            { body: view.html },
          );
          const head = pageHead({
            title: headTitle,
            lang,
            description: lede,
            path,
          });
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeServerPageModule(file, {
            componentName: 'ReferencePage',
            imports: [
              "import { trustedHtml } from '@openelement/element';",
              `import DocShell from ${JSON.stringify(moduleSpecifier(file, SITE_HTML))};`,
            ],
            head,
            propsSource: props,
            render: '<DocShell {...props} />',
          });
          routes.push({ path: routePath, moduleId: file });
        }
      }
      return routes;
    },
    async onBuildComplete(_ledger, outDir) {
      const errorCodes = allErrorCodes();
      await writeFile(
        join(outDir, 'reference-index.json'),
        JSON.stringify({ entries, errorCodes }, null, 2) + '\n',
      );
      const lines = [
        '# openElement',
        '',
        '## Documentation',
        '',
        '- [Getting started](https://openelement.org/start/getting-started/)',
        '- [Tutorial](https://openelement.org/start/tutorial/)',
        '- [Core: components](https://openelement.org/core/components/)',
        '- [Core: routing](https://openelement.org/core/routing/)',
        '- [Guides: styling and DSD](https://openelement.org/guides/styling/)',
        '- [Guides: forms](https://openelement.org/guides/forms/)',
        '- [Guides: security](https://openelement.org/guides/security/)',
        '- [Guides: deployment and runtimes](https://openelement.org/guides/deployment/)',
        '- [Guides: Lit and standalone interop](https://openelement.org/guides/interop/)',
        '- [Guides: CLI, configuration and testing](https://openelement.org/guides/cli-and-config/)',
        '- [Guides: compare with Astro, SvelteKit, Remix and Lit](https://openelement.org/guides/compare/)',
        '- [Guides: FAQ](https://openelement.org/guides/faq/)',
        '- [Element API](https://openelement.org/reference/element/)',
        '- [Router API](https://openelement.org/reference/router/)',
        '- [Error codes & troubleshooting](https://openelement.org/errors/)',
        '- [GitHub Discussions](https://github.com/open-element/openelement/discussions)',
        '- [中文文档](https://openelement.org/zh/)',
        '',
        '## Public API',
        '',
      ];
      for (const { entry, symbols } of entries) {
        lines.push(
          '### ' + entry,
          '',
          ...symbols.map(
            (symbol) => '- ' + symbol.name + ' — ' + symbol.signature.replace(/\s+/g, ' '),
          ),
          '',
        );
      }
      lines.push('## Error codes', '', ...errorCodes.map((code) => '- ' + code), '');
      await writeFile(join(outDir, 'llms.txt'), lines.join('\n'));
    },
  };
}
