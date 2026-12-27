/** Shared bilingual presentation data and projections for /reference and /reference/<pkg>. */
import { renderApiReference } from '@openelement/oros/reference';
import { siteHref } from './site-url.ts';
import type { SiteLocale } from './i18n.ts';
import { apiReference } from '../data/_generated-reference.ts';
import { apiReferencePreview } from '../data/api-reference-previews.ts';

export type ReferenceLocale = SiteLocale;

const BRAND_PROSE = /(?<![A-Za-z0-9_$])OpenElement(?![A-Za-z0-9_$])/g;

export function brandProse(text: string): string {
  return text
    .split('`')
    .map((segment, index) =>
      index % 2 === 1 ? segment : segment.replace(BRAND_PROSE, 'openElement'),
    )
    .join('`');
}

export interface ApiPackageItem {
  id: string;
  name: string;
  copy: string;
  notes: string;
  subpaths: string;
  exportsHref: string;
  exportCount: number;
  badgeLabel: string;
  kind: string;
  kindClass: string;
  kindLabel: string;
}

export interface ApiOptionRow {
  key: string;
  name: string;
  type: string;
  required: string;
  entry: string;
  defaultValue: string;
  description: string;
}

export interface ApiElementItem {
  key: string;
  anchor: string;
  tag: string;
  className: string;
  description: string;
  layer: string;
  hydrate: string;
  module: string;
  status: string;
  properties: string;
  propertiesLabel: string;
  attributes: string;
  events: string;
  slots: string;
  cssParts: string;
  attributesLabel: string;
  eventsLabel: string;
  slotsLabel: string;
  partsLabel: string;
}

export interface ReferenceLookupEntry {
  key: string;
  label: string;
  context: string;
  href: string;
  pkg: string;
}

export const packageCount = apiReference.packages.length;

type AuthoredPackageCopy = {
  copy: Record<ReferenceLocale, string>;
  notes: Record<ReferenceLocale, string[]>;
  kind: 'core' | 'build' | 'optional';
};

export const authoredPackageCopy: Record<string, AuthoredPackageCopy> = {
  protocol: {
    copy: {
      en: 'Shared types for compiled templates, rendering, routing, and errors.',
      zh: '编译模板、渲染、路由和错误共用的类型。',
    },
    notes: {
      en: ['Most apps import these types through the router or element package.'],
      zh: ['应用通常从 router 或 element 包导入这些类型。'],
    },
    kind: 'core',
  },
  element: {
    copy: {
      en: 'Renders compiled custom elements and connects their reactive state in the browser.',
      zh: '将组件函数编译为浏览器原生自定义元素后，用这个运行时渲染和运行它们。',
    },
    notes: {
      en: [
        'Write custom elements as component functions with a configuration export.',
        'Import `signal` for reactive state and `StyleSheet` for component styles.',
      ],
      zh: [
        '用组件函数编写自定义元素，并导出其配置。',
        '从包根导入 `signal` 管理响应式状态，用 `StyleSheet` 编写组件样式。',
      ],
    },
    kind: 'core',
  },
  compiler: {
    copy: {
      en: 'Compiles TSX component functions at build time.',
      zh: '在构建时编译 TSX 组件函数。',
    },
    notes: {
      en: [
        'Install it as a development dependency when building components without the router.',
        'You normally drive it through the `@openelement/router` build; the standalone plugin is `@openelement/compiler/vite`.',
      ],
      zh: [
        '不使用 router 构建组件时，将它安装为开发依赖。',
        '通常通过 `@openelement/router` 构建驱动；独立插件在 `@openelement/compiler/vite`。',
      ],
    },
    kind: 'build',
  },
  router: {
    copy: {
      en: 'The application and build surface: pages, routes, islands, request/render semantics, Vite integration, static generation and Nitro output.',
      zh: '应用与构建面：页面、路由、island、请求/渲染语义、Vite 集成、静态生成与 Nitro 输出。',
    },
    notes: {
      en: [
        'Use `definePage` and the `openElement` sidecar for application authoring.',
        'Use `openElement()` from `@openelement/router/vite` or the generated build task for builds.',
        'Plugin ordering, manifests and content scans are router implementation details.',
      ],
      zh: [
        '用 `definePage` 与 `openElement` sidecar 进行应用创作。',
        '构建使用 `@openelement/router/vite` 的 `openElement()` 或生成的构建任务。',
        '插件顺序、manifest 与内容扫描属于 router 的实现细节。',
      ],
    },
    kind: 'core',
  },
  create: {
    copy: {
      en: 'Creates the starter app and installs its dependencies.',
      zh: '生成起步应用并安装依赖。',
    },
    notes: {
      en: ['Generated projects expose `dev`, `check`, `test`, `build`, `start` and `preview`.'],
      zh: ['生成的项目暴露 `dev`、`check`、`test`、`build`、`start` 与 `preview`。'],
    },
    kind: 'build',
  },
  ui: {
    copy: {
      en: 'Optional ready-to-use custom elements, including buttons, inputs, and dialogs.',
      zh: '可选的现成自定义元素，包括按钮、输入框和对话框。',
    },
    notes: { en: [], zh: [] },
    kind: 'optional',
  },
};

const kindLabels = {
  en: { core: 'CORE', build: 'BUILD', optional: 'OPTIONAL' },
  zh: { core: '核心', build: '构建', optional: '可选' },
} as const;

const exportTags: Record<string, string> = {
  class: '类',
  const: '常量',
  function: '函数',
  interface: '接口',
  namespace: '命名空间',
  public: '公开',
  type: '类型',
};

const exportsUnitLabels = {
  en: 'exports',
  zh: '个导出',
} as const;

export function projectPackages(locale: ReferenceLocale): ApiPackageItem[] {
  const generatedIds = new Set<string>();
  const projected = apiReference.packages.map((pkg) => {
    generatedIds.add(pkg.id);
    const authored = authoredPackageCopy[pkg.id];
    if (!authored) throw new Error(`reference: missing bilingual copy for '${pkg.id}'`);
    const exportCount = pkg.subpaths.reduce((sum, subpath) => sum + subpath.exports.length, 0);
    const kindLabel = kindLabels[locale][authored.kind];
    return {
      id: pkg.id,
      name: pkg.name,
      copy: authored.copy[locale],
      notes: authored.notes[locale].join(' '),
      subpaths: [
        ...pkg.supportedSubpaths.map((path) => (path === '.' ? 'root' : path)),
        ...pkg.internalSubpaths.map((path) => `${path}※`),
      ].join(' · '),
      exportsHref: siteHref(`/reference/${pkg.id}`, locale),
      exportCount,
      badgeLabel: `${kindLabel} · ${exportCount} ${exportsUnitLabels[locale]}`,
      kind: authored.kind,
      kindClass: `kind kind-${authored.kind}`,
      kindLabel,
    };
  });
  for (const id of Object.keys(authoredPackageCopy)) {
    if (!generatedIds.has(id)) throw new Error(`reference: stale package copy for '${id}'`);
  }
  return projected;
}

export function projectReferenceLookupEntries(locale: ReferenceLocale): ReferenceLookupEntry[] {
  const entries: ReferenceLookupEntry[] = [];
  for (const pkg of apiReference.packages) {
    const baseHref = siteHref(`/reference/${pkg.id}`, locale);
    for (const subpath of pkg.subpaths) {
      const subLabel = subpath.subpath === '.' ? 'root' : subpath.subpath;
      for (const item of subpath.exports) {
        entries.push({
          key: item.anchor,
          label: item.name,
          context: `${pkg.name} · ${subLabel}`,
          href: `${baseHref}#${item.anchor}`,
          pkg: pkg.name,
        });
      }
    }
  }
  return entries;
}

export function renderPackageExportsHtml(
  pkgId: string,
  locale: ReferenceLocale,
  labels: { requiredLabel: string; optionalLabel: string },
): string {
  const target = apiReference.packages.find((pkg) => pkg.id === pkgId);
  if (!target) throw new Error(`reference: unknown package '${pkgId}'`);
  const zh = locale === 'zh';
  const protocolHref = pkgId === 'protocol' ? '' : siteHref('/reference/protocol', locale);
  const packages = [
    {
      id: target.id,
      name: target.name,
      subpaths: target.subpaths.map(({ label, exports }) => ({
        label,
        exports: exports.map((item) => ({
          ...item,
          preview: apiReferencePreview(item, locale),
          tags: [item.kind, item.stability]
            .filter(Boolean)
            .map((tag) => (zh ? (exportTags[tag] ?? tag) : tag))
            .join(' · '),
          link:
            item.anchor === 'api-router-root-definePage'
              ? {
                  href: `https://github.com/open-element/openelement/blob/main/${item.source.path}#L${item.source.line}`,
                  label: zh ? '查看重载声明' : 'View overload declarations',
                }
              : undefined,
        })),
      })),
    },
  ];
  return renderApiReference(packages, {
    requiredLabel: labels.requiredLabel,
    optionalLabel: labels.optionalLabel,
    sourceLang: 'en',
    lang: locale,
    ...(zh && {
      unit: '个导出',
      regionLabel: '导出列表',
      sourceLabel: '英文源码说明',
      optionsLabel: '参数选项和源码位置',
      rootLabel: '顶层导出',
      fullReference: (entry) => `完整说明（${entry}）`,
    }),
    controls: {
      hintId: 'export-keyboard-hint',
      browse: zh ? '随页面滚动此列表' : 'Scroll this list with the page',
      more: zh ? '继续向下阅读' : 'Continue reading',
      top: zh ? '回到列表开头' : 'Back to list top',
      hint: zh ? '↑ ↓ 选择 · Tab 查看 · Esc 返回' : '↑ ↓ Select · Tab inspect · Esc return',
      buttonClass:
        'min-h-11 w-full cursor-pointer px-4 text-start text-sm text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
      hintClass:
        'm-0 flex flex-wrap justify-between gap-x-2 gap-y-1 px-4 pb-3 text-xs text-muted-foreground',
    },
    inline: (value) =>
      value
        .split(
          /("Form actions" section|(?<=see )ProblemDetails(?=\.)|(?<=See )`ActionResult`(?= for))/,
        )
        .map((label) => {
          if (label === '"Form actions" section')
            return {
              label,
              href: siteHref(
                zh ? '/guide/routing-and-data#表单-action' : '/guide/routing-and-data#form-actions',
                locale,
              ),
            };
          if (label === 'ProblemDetails')
            return { label, href: `${protocolHref}#api-protocol-root-ProblemDetails` };
          if (label === '`ActionResult`')
            return {
              label: 'ActionResult',
              href: `${protocolHref}#api-protocol-root-ActionResult`,
            };
          return label;
        }),
  });
}

interface GeneratedElementDetail {
  name?: string;
  type?: string;
  description?: string;
  default?: string;
}

export function projectConfigOptions(requiredLabel: string, optionalLabel: string): ApiOptionRow[] {
  const router = apiReference.packages.find((pkg) => pkg.id === 'router');
  const rows = new Map<string, ApiOptionRow[]>();
  for (const [subpath, entry, label] of [
    ['.', 'OpenElementUserConfig', 'openelement.config.ts'],
    ['./vite', 'openElement', 'openElement()'],
  ] as const) {
    const record = router?.subpaths
      .find((item) => item.subpath === subpath)
      ?.exports.find((item) => item.name === entry);
    if (!record?.options.length) throw new Error(`reference: missing options for ${entry}()`);
    for (const option of record.options) {
      const variants = rows.get(option.name) ?? [];
      const first = variants[0];
      const required = option.required ? requiredLabel : optionalLabel;
      const defaultValue = option.default ? `= ${option.default}` : '';
      if (
        first &&
        first.type === option.type &&
        first.required === required &&
        first.defaultValue === defaultValue
      ) {
        first.entry += ` / ${label}`;
        continue;
      }
      variants.push({
        key: `config-option-${option.name}${first ? '-vite' : ''}`,
        entry: label,
        name: option.name,
        type: option.type,
        required,
        defaultValue,
        description: brandProse(option.description),
      });
      rows.set(option.name, variants);
    }
  }
  return [...rows.values()].flat();
}

function detailLine(details: readonly GeneratedElementDetail[]): string {
  return details
    .map((detail) => {
      const name = detail.name === '' ? '(default)' : (detail.name ?? '');
      const type = typeof detail.type === 'string' && detail.type !== '' ? `: ${detail.type}` : '';
      const initial = detail.type === 'string' ? JSON.stringify(detail.default) : detail.default;
      const fallback = typeof initial === 'string' ? ` = ${initial}` : '';
      const description =
        typeof detail.description === 'string' && detail.description !== ''
          ? ` — ${brandProse(detail.description)}`
          : '';
      return `${name}${type}${fallback}${description}`;
    })
    .join('; ');
}

export function projectElementEntries(labels: {
  experimentalLabel: string;
  propertiesLabel: string;
  attributesLabel: string;
  eventsLabel: string;
  slotsLabel: string;
  partsLabel: string;
}): ApiElementItem[] {
  return apiReference.elements.map((element) => ({
    key: element.anchor,
    anchor: element.anchor,
    tag: `<${element.tag}>`,
    className: element.className,
    description: brandProse(element.description),
    layer: element.layer,
    hydrate: element.hydrate,
    module: element.module,
    status: element.status === 'experimental' ? labels.experimentalLabel : '',
    properties: detailLine(element.propertyOnly),
    propertiesLabel: element.propertyOnly.length ? labels.propertiesLabel : '',
    attributes: detailLine(element.attributes),
    events: detailLine(element.events),
    slots: detailLine(element.slots),
    cssParts: detailLine(element.cssParts),
    attributesLabel: element.attributes.length ? labels.attributesLabel : '',
    eventsLabel: element.events.length ? labels.eventsLabel : '',
    slotsLabel: element.slots.length ? labels.slotsLabel : '',
    partsLabel: element.cssParts.length ? labels.partsLabel : '',
  }));
}
