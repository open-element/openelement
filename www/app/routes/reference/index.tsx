/** WWW API Reference overview page — links to per-package export pages + config options + UI elements. */
import type { PageProps } from '@openelement/router';
import type { TrustedHtml } from '@openelement/element';
import { siteHead } from '#site-ui/head.ts';
import { normalizeSiteHref, siteHref } from '#site-ui/site-url.ts';
import { contentLocale, type SiteLocale } from '#site-ui/i18n.ts';
import '#site-ui/open-reading-shell.tsx';
import '../../site-ui/open-section-frame.tsx';
import '../../components/open-page-rail.ts';
import '../../components/open-registry-lookup.tsx';
import { PageRailOutline } from '../../site-ui/open-page-rail-outline.tsx';
import { renderWaBadge, renderWaCallout } from '../../site-ui/web-awesome-ssr.ts';
import { OPENELEMENT_VERSION, sourceLineStamp } from '../../data/version.ts';
import {
  packageCount,
  projectConfigOptions,
  projectElementEntries,
  projectPackages,
  type ApiElementItem,
  type ApiOptionRow,
  type ApiPackageItem,
} from '../../site-ui/reference-data.ts';

export const meta = { section: 'Reference', label: 'API Reference', order: 5 };

type Locale = SiteLocale;

const content = {
  en: {
    headTitle: 'API Reference',
    headDescription: `Explore the supported openElement API surface across ${packageCount} packages. Find import paths, configuration options, and custom elements.`,
    pageTitle: 'API Reference',
    lede: (v: string) => `Look up import paths, signatures, and configuration for ${v}.`,
    s1Index: '01 / interface rule',
    s1Title: 'Start with routes and components',
    s1Copy:
      'Default-export a page function to define a route, and declare head, loader, action and render as named exports. Use an openElement sidecar beside a component function to set its custom element tag and when it becomes interactive.',
    s1Links: [
      { label: 'Build a page and custom element', href: '/guide/getting-started#build-a-page' },
      { label: 'Routing and Data', href: '/guide/routing-and-data' },
    ],
    lookupLabel: 'Find an exported symbol',
    lookupExample: 'Form',
    lookupHint: 'Enter a name such as Form, or choose a package to browse its exports.',
    lookupSubmit: 'Find',
    lookupFallback:
      'Filtering needs JavaScript. Choose any package below to browse every exported symbol without JavaScript.',
    packageLabel: 'Package',
    allPackagesLabel: 'All packages',
    s2Index: '02 / packages and exports',
    s2Title: `${packageCount} supported packages`,
    s2Copy:
      'Select a package to open its full export reference. Append a subpath to the package name, for example @openelement/router/vite.',
    exportsUnit: 'exports',
    changelogLabel: 'See published versions in the changelog',
    railPackages: 'Packages',
    railElements: 'Elements',
    railOptions: 'Config options',
    s4Index: '04 / element reference',
    s4Title: 'Custom elements',
    s4Copy:
      'Check the attributes, properties, events, slots and CSS parts of each @openelement/ui element.',
    attributesLabel: 'HTML attributes',
    propertiesLabel: 'JS-only properties',
    eventsLabel: 'Events',
    slotsLabel: 'Slots',
    partsLabel: 'CSS parts',
    experimentalLabel: 'experimental',
    s5Index: '03 / config options',
    s5Title: 'Where to set each option',
    s5Copy:
      'Set options in openelement.config.ts (typed with OpenElementUserConfig) or pass them to openElement() in Vite. Choose one location for the project. When the accepted types differ, the table shows one row per entry point. Dots indicate nested objects.',
    headOption: 'Option',
    headOptionType: 'Type',
    headOptionRequired: 'Configure in',
    requiredLabel: 'required',
    optionalLabel: 'optional',
    footnote: (v: string) =>
      `※ Internal subpaths serve framework tooling and generated code. Precompiled packages use the versioned component ABI. The ${v} author API is split by package.`,
  },
  zh: {
    headTitle: 'API 参考',
    headDescription: `查阅 openElement 受支持的 API 面，了解 ${packageCount} 个包的导入路径、配置选项和自定义元素。`,
    pageTitle: 'API 参考',
    lede: (v: string) => `查阅 ${v} 的导入路径、签名和配置选项。`,
    s1Index: '01 / 接口规则',
    s1Title: '从路由和组件开始',
    s1Copy:
      '默认导出页面函数即可定义路由，并用命名导出声明 head、loader、action 和 render。在组件函数旁用 openElement sidecar 声明自定义元素的标签名和启用交互的时机。',
    s1Links: [
      { label: '编写页面和自定义元素', href: '/zh/guide/getting-started#写一个页面' },
      { label: '路由与数据', href: '/zh/guide/routing-and-data' },
    ],
    lookupLabel: '查找导出的符号',
    lookupExample: 'Form',
    lookupHint: '输入名称（如 Form），或选择一个包浏览其中的导出项。',
    lookupSubmit: '查找',
    lookupFallback: '交互式筛选需要 JavaScript。点击下方任意包即可无脚本浏览该包全部导出项。',
    packageLabel: '包',
    allPackagesLabel: '所有包',
    s2Index: '02 / 包和导出参考',
    s2Title: `${packageCount} 个受支持的包`,
    s2Copy:
      '点击任意包名打开其独立导出参考页。导入子路径时，在包名后加上路径，例如 @openelement/router/vite。',
    exportsUnit: '个导出',
    changelogLabel: '在更新日志中查看已发布版本',
    railPackages: '按包查阅',
    railElements: '元素',
    railOptions: '配置选项',
    s4Index: '04 / 元素参考',
    s4Title: '自定义元素',
    s4Copy: '查看 @openelement/ui 各组件的属性、事件、插槽和 CSS parts。',
    attributesLabel: 'HTML 属性',
    propertiesLabel: '仅限 JS 的属性',
    eventsLabel: '事件',
    slotsLabel: '插槽',
    partsLabel: 'CSS parts',
    experimentalLabel: '实验性',
    s5Index: '03 / 配置选项',
    s5Title: '配置项写在哪里',
    s5Copy:
      '项目统一在一处配置，可在 openelement.config.ts 中用 OpenElementUserConfig 类型标注配置对象，也可在 Vite 中使用 openElement()。同名选项接受的类型不同时，表中按入口分行列出。点号表示嵌套对象。',
    headOption: '选项',
    headOptionType: '类型',
    headOptionRequired: '配置入口',
    requiredLabel: '必填',
    optionalLabel: '可选',
    footnote: (v: string) =>
      `※ 内部子路径供框架工具和生成代码使用。预编译组件包遵循版本化的组件 ABI。${v} 的作者 API 按包独立分页列出。`,
  },
} as const;

export function ReferencePage(props: {
  metadata: { breadcrumb: string; title: string; lede: string };
  railItems: Array<{ id: string; href: string; label: string; depth: string }>;
  s1Index: string;
  s1Title: string;
  s1Copy: string;
  s1Links: ReadonlyArray<{ label: string; href: string }>;
  lookupLabel: string;
  lookupExample: string;
  lookupHint: string;
  lookupSubmit: string;
  lookupAction: string;
  lookupFallback: string;
  lookupPackages: Array<{ key: string; name: string }>;
  packageLabel: string;
  allPackagesLabel: string;
  jumpLinks: Array<{ label: string; href: string }>;
  s2Index: string;
  s2Title: string;
  s2BadgeHtml: TrustedHtml;
  s2Copy: string;
  exportsUnit: string;
  changelogLabel: string;
  changelogHref: string;
  footnoteCallout: TrustedHtml;
  packages: ApiPackageItem[];
  s5Index: string;
  s5Title: string;
  s5Copy: string;
  headOption: string;
  headOptionType: string;
  headOptionRequired: string;
  configOptions: ApiOptionRow[];
  s4Index: string;
  s4Title: string;
  s4Copy: string;
  elementEntries: ApiElementItem[];
  locale: string;
}) {
  return (
    <div class='page-reference text-foreground' data-registry='reference' data-pagefind-body>
      <open-reading-shell meta rail footer metadata={props.metadata} locale={props.locale}>
        <div slot='rail'>
          <PageRailOutline items={props.railItems} locale={props.locale} />
        </div>
        <open-registry-lookup
          label={props.lookupLabel}
          example={props.lookupExample}
          submit={props.lookupSubmit}
          hint={props.lookupHint}
          action={props.lookupAction}
          fallback={props.lookupFallback}
          index-url='/reference-index.json'
          packages={props.lookupPackages}
          package-label={props.packageLabel}
          all-packages-label={props.allPackagesLabel}
        ></open-registry-lookup>
        <div class='flex flex-wrap gap-x-4 gap-y-2'>
          {props.jumpLinks.map((link) => (
            <a
              class='text-sm text-primary underline underline-offset-4'
              href={link.href}
              key={link.href}
            >
              {link.label}
            </a>
          ))}
        </div>
        <open-section-frame>
          <span slot='index'>{props.s1Index}</span>
          <span slot='title'>{props.s1Title}</span>
          <span slot='copy'>
            {props.s1Copy}
            <span class='mt-2 flex flex-wrap gap-x-3 gap-y-1'>
              {props.s1Links.map((link) => (
                <a
                  class='text-primary no-underline hover:underline'
                  href={link.href}
                  key={link.href}
                >
                  {link.label}
                </a>
              ))}
            </span>
          </span>
        </open-section-frame>
        <open-section-frame>
          <span slot='index'>{props.s2Index}</span>
          <span slot='title'>
            {props.s2Title}{' '}
            <span
              class='ms-2 inline-block align-middle'
              innerHTML={props.s2BadgeHtml}
              trustedHtml
            ></span>
          </span>
          <span slot='copy'>
            {props.s2Copy}{' '}
            <a class='text-primary underline underline-offset-4' href={props.changelogHref}>
              {props.changelogLabel}
            </a>
          </span>
          <div class='border-t border-border' id='api-reference'>
            {props.packages.map((pkg) => (
              <article class='pkg-card group' id={pkg.id} data-kind={pkg.kind} key={pkg.id}>
                <div class='pkg-card-head'>
                  <h3 class='pkg-card-name min-w-0'>
                    <a href={pkg.exportsHref} class='underline underline-offset-4'>
                      {pkg.name}
                    </a>
                  </h3>
                  <span class={pkg.kindClass}>{pkg.badgeLabel}</span>
                </div>
                <p class='pkg-card-copy'>{pkg.copy}</p>
                <p class='pkg-card-note empty:hidden'>{pkg.notes}</p>
                <p class='pkg-card-import'>{pkg.subpaths}</p>
              </article>
            ))}
            <footer class='pt-6'>
              <div innerHTML={props.footnoteCallout} trustedHtml></div>
            </footer>
          </div>
        </open-section-frame>
        <open-section-frame>
          <span slot='index'>{props.s5Index}</span>
          <span slot='title'>{props.s5Title}</span>
          <span slot='copy'>{props.s5Copy}</span>
          <div class='border-t border-border' id='config-options'>
            <div class='ref-config-head' aria-hidden='true'>
              <span>{props.headOption}</span>
              <span>{props.headOptionType}</span>
              <span>{props.headOptionRequired}</span>
            </div>
            {props.configOptions.map((option) => (
              <div id={option.key} key={option.key}>
                <div>
                  <b>{option.name}</b>
                  <span>{option.defaultValue}</span>
                </div>
                <div>
                  <code>{option.type}</code>
                  <p lang='en'>{option.description}</p>
                </div>
                <div>
                  <code>{option.entry}</code>
                  <span>{option.required}</span>
                </div>
              </div>
            ))}
          </div>
        </open-section-frame>
        <open-section-frame>
          <span slot='index'>{props.s4Index}</span>
          <span slot='title'>{props.s4Title}</span>
          <span slot='copy'>{props.s4Copy}</span>
          <div class='border-t border-border' id='element-reference'>
            {props.elementEntries.map((element) => (
              <div id={element.anchor} key={element.key}>
                <div>
                  <span class='inline text-primary font-mono text-(length:--text-base) font-bold wrap-anywhere'>
                    {element.tag}
                  </span>
                  <span class='mt-1 block text-(length:--text-xs) text-muted-foreground wrap-anywhere'>
                    {element.className}
                  </span>
                  <span class='me-1 rounded-md bg-border px-2 py-1 text-(length:--text-xs) text-primary empty:hidden'>
                    {element.layer}
                  </span>
                  <span class='me-1 rounded-md bg-border px-2 py-1 text-(length:--text-xs) text-primary empty:hidden'>
                    {element.hydrate}
                  </span>
                  <span class='me-1 rounded-md bg-transparent px-2 py-1 text-(length:--text-xs) text-primary empty:hidden shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-ring)_55%,transparent)]'>
                    {element.status}
                  </span>
                </div>
                <p class='m-0 text-(length:--text-sm) leading-normal text-muted-foreground'>
                  {element.description}
                </p>
                <span class='font-mono text-(length:--text-xs) text-muted-foreground wrap-anywhere'>
                  {element.module}
                </span>
                <div class='ref-element-details'>
                  <span>
                    <b>{element.attributesLabel}</b>
                    {element.attributes}
                  </span>
                  <span>
                    <b>{element.propertiesLabel}</b>
                    {element.properties}
                  </span>
                  <span>
                    <b>{element.eventsLabel}</b>
                    {element.events}
                  </span>
                  <span>
                    <b>{element.slotsLabel}</b>
                    {element.slots}
                  </span>
                  <span>
                    <b>{element.partsLabel}</b>
                    {element.cssParts}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </open-section-frame>
      </open-reading-shell>
    </div>
  );
}

export const head = ({ locale }: PageProps) => {
  const resolved = contentLocale(locale ?? 'en');
  const copy = content[resolved];
  return siteHead({
    route: '/reference',
    locale: resolved,
    title: copy.headTitle,
    description: copy.headDescription,
  });
};

function projectReferencePageProps({ locale }: { locale: string }) {
  const resolved: Locale = contentLocale(locale ?? 'en');
  const t = content[resolved];
  const packages = projectPackages(resolved);
  return {
    metadata: {
      breadcrumb: resolved === 'zh' ? '参考' : 'Reference',
      title: t.pageTitle,
      lede: t.lede(sourceLineStamp(resolved)),
    },
    railItems: [
      { id: 'api-reference', href: '#api-reference', label: t.railPackages, depth: '2' },
      ...packages.map((pkg) => ({
        id: pkg.id,
        href: `#${pkg.id}`,
        label: pkg.name,
        depth: '3',
      })),
      { id: 'config-options', href: '#config-options', label: t.railOptions, depth: '2' },
      { id: 'element-reference', href: '#element-reference', label: t.railElements, depth: '2' },
    ],
    s1Index: t.s1Index,
    s1Title: t.s1Title,
    s1Copy: t.s1Copy,
    s1Links: t.s1Links.map((link) => ({ ...link, href: normalizeSiteHref(link.href) })),
    lookupLabel: t.lookupLabel,
    lookupExample: t.lookupExample,
    lookupHint: t.lookupHint,
    lookupSubmit: t.lookupSubmit,
    lookupAction: `${siteHref('/reference', resolved)}#api-reference`,
    lookupFallback: t.lookupFallback,
    lookupPackages: packages.map((pkg) => ({ key: pkg.id, name: pkg.name })),
    packageLabel: t.packageLabel,
    allPackagesLabel: t.allPackagesLabel,
    jumpLinks: [
      { label: t.railPackages, href: '#api-reference' },
      { label: t.railOptions, href: '#config-options' },
      { label: t.railElements, href: '#element-reference' },
    ],
    s2Index: t.s2Index,
    s2Title: t.s2Title,
    s2BadgeHtml: renderWaBadge(OPENELEMENT_VERSION, {
      variant: 'brand',
      appearance: 'filled-outlined',
      pill: true,
    }),
    s2Copy: t.s2Copy,
    exportsUnit: t.exportsUnit,
    changelogLabel: t.changelogLabel,
    changelogHref: siteHref('/changelog', resolved),
    footnoteCallout: renderWaCallout(t.footnote(OPENELEMENT_VERSION), {
      variant: 'neutral',
      appearance: 'outlined',
      size: 'small',
    }),
    packages,
    s5Index: t.s5Index,
    s5Title: t.s5Title,
    s5Copy: t.s5Copy,
    headOption: t.headOption,
    headOptionType: t.headOptionType,
    headOptionRequired: t.headOptionRequired,
    configOptions: projectConfigOptions(t.requiredLabel, t.optionalLabel),
    s4Index: t.s4Index,
    s4Title: t.s4Title,
    s4Copy: t.s4Copy,
    elementEntries: projectElementEntries(t),
    locale: resolved,
  };
}

export default function ReferencePageRoute({ locale }: PageProps) {
  const props = projectReferencePageProps({ locale });
  return <ReferencePage {...props} />;
}
