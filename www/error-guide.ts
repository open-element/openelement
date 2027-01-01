/**
 * The canonical anchored error guide rendered at `/errors/` and `/zh/errors/`.
 *
 * One renderer, one data source (`error-codes.ts`): every documented code gets a
 * permanent `id="<CODE>"` anchor and a clickable link, each family carries a
 * Cause/Fix summary and guide links, and high-frequency/Beta 4 codes add a
 * Before/After example in both locales.
 */
import { escapeHtml } from './escape-html.ts';
import type { OutlineItem } from './navigation.ts';
import {
  codesByFamily,
  errorDetail,
  errorFamily,
  ERROR_FAMILY_BY_ID,
  type ErrorFamilyId,
  type LocalizedText,
} from './error-codes.ts';

const MIGRATION_GUIDE =
  'https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md';

const GUIDE_LABELS: Readonly<Record<string, LocalizedText>> = {
  '/core/components/': { en: 'Components', zh: '组件' },
  '/core/routing/': { en: 'Routing', zh: '路由与数据' },
  '/guides/forms/': { en: 'Forms', zh: '表单' },
  '/guides/security/': { en: 'Security', zh: '安全' },
  '/guides/styling/': { en: 'Styling and DSD', zh: '样式与 DSD' },
  '/guides/interop/': { en: 'Lit and standalone interop', zh: 'Lit 与独立互操作' },
  '/guides/cli-and-config/': { en: 'CLI, configuration and testing', zh: 'CLI、配置与测试' },
  '/guides/deployment/': { en: 'Deployment and runtimes', zh: '部署与运行时' },
  [MIGRATION_GUIDE]: { en: 'Beta 3 → Beta 4 migration guide', zh: 'Beta 3 → Beta 4 迁移指南' },
};

const SHORT_GUIDANCE: Readonly<
  Record<ErrorFamilyId, { cause: LocalizedText; fix: LocalizedText }>
> = {
  compiler: {
    cause: {
      en: 'TSX or authoring contract refused at build time.',
      zh: '源码或作者契约在构建期被拒绝。',
    },
    fix: {
      en: 'Fix the located source or run `oe migrate beta4`.',
      zh: '修复被指出的源码，或运行 `oe migrate beta4`。',
    },
  },
  route: {
    cause: {
      en: 'Route exports or page head violate the routing contract.',
      zh: '路由导出或页面 head 违反路由契约。',
    },
    fix: {
      en: 'Match the route convention; see the routing guide.',
      zh: '遵循路由约定；见路由指南。',
    },
  },
  migrate: {
    cause: {
      en: 'Beta 3 syntax or a historical file layout was reported.',
      zh: '报告了 Beta 3 写法或历史文件布局。',
    },
    fix: {
      en: 'Run `oe migrate beta4` and resolve any TODO markers.',
      zh: '运行 `oe migrate beta4` 并处理 TODO 标记。',
    },
  },
  forms: {
    cause: {
      en: 'Form or CSRF origin-policy contract violated.',
      zh: '表单或 CSRF 来源策略契约被违反。',
    },
    fix: {
      en: 'Use compiled `<Form>`, `fail(4xx, data)` and bare origins.',
      zh: '使用编译后的 `<Form>`、`fail(4xx, data)` 与裸来源。',
    },
  },
  package: {
    cause: {
      en: 'Component-package manifest, styles, declarations or tag are invalid.',
      zh: '组件包清单、样式、声明或标签不合法。',
    },
    fix: {
      en: 'Fix the package inputs; live package modules need an explicit `tag`.',
      zh: '修正包输入；live 包模块必须显式声明 `tag`。',
    },
  },
  cli: {
    cause: {
      en: 'CLI target/config/version check or project scan failed.',
      zh: 'CLI 目标/配置/版本检查或项目扫描失败。',
    },
    fix: {
      en: 'Follow the reported fix and rerun `oe doctor` or `oe explain`.',
      zh: '按修复建议处理后重跑 `oe doctor` 或 `oe explain`。',
    },
  },
  config: {
    cause: {
      en: 'Invalid configuration, middleware, descriptor or adapter option.',
      zh: '配置、中间件、描述符或适配器选项非法。',
    },
    fix: {
      en: 'Fix the `openElement()` / middleware / adapter input per the CLI guide.',
      zh: '按 CLI 指南修正 `openElement()` / 中间件 / 适配器输入。',
    },
  },
  build: {
    cause: {
      en: 'Build scan, descriptor, page head or renderer seam failed.',
      zh: '构建扫描、描述符、页面 head 或渲染器接缝失败。',
    },
    fix: {
      en: 'Fix the named file or config and rerun `oe build`.',
      zh: '修复被指出的文件或配置并重跑 `oe build`。',
    },
  },
  ssg: {
    cause: {
      en: 'Static render, prerender, CSP-meta or output hygiene failed.',
      zh: '静态渲染、预渲染、CSP meta 或输出清理失败。',
    },
    fix: {
      en: 'Fix routes/status/CSP headers per the deployment guide.',
      zh: '按部署指南修正路由/状态/CSP 头。',
    },
  },
  island: {
    cause: {
      en: 'Island declaration or delivery metadata is invalid.',
      zh: '交互岛声明或交付元数据非法。',
    },
    fix: {
      en: 'Use zero-config islands with call-site hydration and CSS imports.',
      zh: '使用零配置交互岛、调用点水合与 CSS 导入。',
    },
  },
  client: {
    cause: {
      en: 'Client chunk, entry boundary or asset-manifest identity failed.',
      zh: '客户端分块、入口边界或资源清单身份失败。',
    },
    fix: {
      en: 'Remove server-only imports, keep tags unique and run a clean build.',
      zh: '移除仅服务端导入、保持标签唯一并重新完整构建。',
    },
  },
  runtime: {
    cause: {
      en: 'Compiled DOM claim, binding, list or stylesheet runtime invariant failed.',
      zh: '编译 DOM 的 claim、绑定、列表或样式表运行时约束失败。',
    },
    fix: {
      en: 'Keep SSR DOM and templates in sync; check keys and stylesheets.',
      zh: '保持 SSR DOM 与模板一致；检查列表键与样式表。',
    },
  },
  stream: {
    cause: {
      en: 'Stream frame budget, field, manifest or serialization check failed.',
      zh: '流帧预算、字段、清单或序列化校验失败。',
    },
    fix: {
      en: 'Use plain serializable payloads within the stream manifest budget.',
      zh: '在流清单预算内使用可序列化的普通载荷。',
    },
  },
};

const TOP_CODES = [
  'OEC9043',
  'OEC9050',
  'OEC9051',
  'OEC9053',
  'OEC9055',
  'OEC9058',
  'OE-ROUTE-006',
  'OE-ROUTE-009',
  'OE_CSRF_INVALID_ALLOWED_ORIGIN',
  'OE_SSG_CSP_META_UNSUPPORTED',
  'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
  'OE_UNTRUSTED_HTML_SINK',
] as const;

function pick(text: LocalizedText | undefined, zh: boolean): string {
  return text?.[zh ? 'zh' : 'en'] ?? '';
}

/** Escape HTML, then turn `backticked` spans into inline code. */
function richText(value: string): string {
  return escapeHtml(value).replace(/`([^`]+)`/g, '<code>$1</code>');
}

function localizedHref(href: string, zh: boolean): string {
  if (/^https?:/i.test(href)) return href;
  const path = href.startsWith('/') ? href : '/' + href;
  return zh ? '/zh' + path : path;
}

function guideLinks(guides: readonly string[], zh: boolean): string {
  if (guides.length === 0) return '';
  const links = guides
    .map((href) => {
      const label = pick(GUIDE_LABELS[href], zh) || href;
      return (
        '<a class="text-foreground underline underline-offset-4 hover:decoration-2" href="' +
        escapeHtml(localizedHref(href, zh)) +
        '">' +
        escapeHtml(label) +
        (zh ? ' →' : ' →') +
        '</a>'
      );
    })
    .join(' · ');
  return (
    '<p class="oe-error-family-links mt-2 text-sm leading-relaxed text-muted-foreground">' +
    links +
    '</p>'
  );
}

function codeBlock(label: string, code: string, ariaLabel: string): string {
  return (
    '<div>' +
    '<p class="oe-error-diff-label">' +
    escapeHtml(label) +
    '</p>' +
    '<pre tabindex="0" role="region" aria-label="' +
    escapeHtml(ariaLabel) +
    '"><code>' +
    escapeHtml(code) +
    '</code></pre>' +
    '</div>'
  );
}

function codeArticle(
  code: string,
  familyDefault: { cause: LocalizedText; fix: LocalizedText },
  zh: boolean,
): string {
  const detail = errorDetail(code);
  const cause = pick(detail?.cause, zh) || pick(familyDefault.cause, zh);
  const fix = pick(detail?.fix, zh) || pick(familyDefault.fix, zh);
  const beforeAfter =
    detail?.before !== undefined && detail.after !== undefined
      ? '<div class="oe-error-diff">' +
        codeBlock(
          zh ? '修复前' : 'Before',
          detail.before,
          (zh ? '修复前示例：' : 'Before fix example: ') + code,
        ) +
        codeBlock(
          zh ? '修复后' : 'After',
          detail.after,
          (zh ? '修复后示例：' : 'After fix example: ') + code,
        ) +
        '</div>'
      : '';
  const guides = detail?.guides ? guideLinks(detail.guides, zh) : '';
  return (
    '<article id="' +
    escapeHtml(code) +
    '" class="oe-error-entry">' +
    '<h3>' +
    '<a class="oe-error-anchor" href="#' +
    escapeHtml(code) +
    '">' +
    escapeHtml(code) +
    '</a>' +
    '</h3>' +
    '<p>' +
    '<strong>' +
    (zh ? '原因' : 'Cause') +
    ':</strong> ' +
    richText(cause) +
    '</p>' +
    '<p>' +
    '<strong>' +
    (zh ? '修复' : 'Fix') +
    ':</strong> ' +
    richText(fix) +
    '</p>' +
    guides +
    beforeAfter +
    '</article>'
  );
}

export interface ErrorGuideView {
  readonly html: string;
  readonly outline: OutlineItem[];
}

export function errorGuide(lang: string): ErrorGuideView {
  const zh = lang.toLowerCase().startsWith('zh');
  const grouped = codesByFamily();
  const total = grouped.reduce((sum, group) => sum + group.codes.length, 0);
  const outline: OutlineItem[] = grouped.map(({ family }) => ({
    id: 'errors-family-' + family.id,
    label: pick(family.title, zh),
    level: 2,
  }));
  const topLinks = TOP_CODES.map((code) => {
    const family = ERROR_FAMILY_BY_ID.get(errorFamily(code));
    return (
      '<a class="inline-flex items-center rounded-md border border-border px-2.5 py-1 font-mono text-xs text-foreground no-underline transition-colors hover:bg-muted" href="#' +
      escapeHtml(code) +
      '" title="' +
      escapeHtml(pick(family?.title, zh)) +
      '">' +
      escapeHtml(code) +
      '</a>'
    );
  }).join('');
  const intro =
    '<p class="mb-4 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? `openElement 的全部稳定诊断代码——Element 运行时、Router、TSX 编译器、Beta 4 代码重写与 CLI——共 ${total} 个，按家族列出原因（Cause）、修复（Fix）与常见修复前后示例。每个代码都有永久锚点，可直接用 <code>/zh/errors/#CODE</code> 链接；旧地址 <code>/zh/reference/errors/</code> 已 301 跳转到这里。`
      : `Every stable diagnostic code emitted by openElement — Element runtime, Router, the TSX compiler, the Beta 4 codemod and the CLI — ${total} codes grouped by family with Cause, Fix and before/after examples for the most common Beta 4 failures. Every code has a permanent anchor: link directly with <code>/errors/#CODE</code>. The old <code>/reference/errors/</code> URL redirects here with a 301.`) +
    '</p>' +
    '<p class="mb-4 max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">' +
    (zh
      ? '构建诊断统一使用 <code>openelement.diagnostics/1</code> 信封（<code>{ code, severity, loc, reason, fix }</code>）；运行 <code>oe explain &lt;file-or-route&gt; --json</code> 可以查看组件存活性与测量字节，运行 <code>oe doctor --strict</code> 检查项目健康与残留 sidecar。'
      : 'Build diagnostics use the <code>openelement.diagnostics/1</code> envelope (<code>{ code, severity, loc, reason, fix }</code>); run <code>oe explain &lt;file-or-route&gt; --json</code> for liveness and measured bytes, or <code>oe doctor --strict</code> to check project health and leftover sidecars.') +
    '</p>' +
    '<nav class="oe-error-top mb-2 flex flex-wrap items-center gap-2" aria-label="' +
    (zh ? '常见错误代码' : 'Common error codes') +
    '">' +
    '<span class="font-mono text-[11px] font-bold tracking-[0.1em] text-muted-foreground uppercase">' +
    (zh ? '常见' : 'Common') +
    '</span>' +
    topLinks +
    '</nav>';
  const sections = grouped
    .map(({ family, codes }) => {
      const title = pick(family.title, zh);
      const short = SHORT_GUIDANCE[family.id];
      const articles = codes.map((code) => codeArticle(code, short, zh)).join('');
      return (
        '<section id="errors-family-' +
        family.id +
        '" class="oe-error-family mt-10 scroll-mt-24" data-error-family="' +
        family.id +
        '">' +
        '<h2 class="m-0 mb-3 border-b border-border pb-2 font-mono text-base font-semibold text-foreground">' +
        escapeHtml(title) +
        ' <span class="ml-1 align-middle font-mono text-[11px] font-normal text-muted-foreground">' +
        escapeHtml(family.codePrefix) +
        '</span>' +
        '<a class="heading-anchor" href="#errors-family-' +
        family.id +
        '" aria-label="' +
        escapeHtml((zh ? '链接到“' : 'Link to “') + title + '”') +
        '"></a>' +
        '</h2>' +
        '<p class="m-0 text-[15px] leading-relaxed text-muted-foreground">' +
        richText(pick(family.summary, zh)) +
        '</p>' +
        '<dl class="oe-error-family-summary my-3 grid gap-x-3 gap-y-1 rounded-xl border border-border bg-card p-4 text-[14px] leading-relaxed text-muted-foreground md:grid-cols-[5.5rem_minmax(0,1fr)]">' +
        '<dt class="font-mono text-[11px] font-bold tracking-[0.1em] text-foreground uppercase">' +
        (zh ? '原因' : 'Cause') +
        '</dt><dd class="m-0 mb-2">' +
        richText(pick(family.cause, zh)) +
        '</dd>' +
        '<dt class="font-mono text-[11px] font-bold tracking-[0.1em] text-foreground uppercase">' +
        (zh ? '修复' : 'Fix') +
        '</dt><dd class="m-0">' +
        richText(pick(family.fix, zh)) +
        '</dd>' +
        '</dl>' +
        guideLinks(family.guides, zh) +
        '<div class="oe-error-entries">' +
        articles +
        '</div>' +
        '</section>'
      );
    })
    .join('');
  return {
    html: '<div class="oe-error-guide" data-error-guide>' + intro + sections + '</div>',
    outline,
  };
}
