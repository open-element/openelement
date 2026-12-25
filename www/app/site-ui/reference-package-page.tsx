/** Shared per-package API reference route view and factory. */
import { trustedHtml, type TrustedHtml } from '@openelement/element';
import { siteHead } from './head.ts';
import { contentLocale, type SiteLocale } from './i18n.ts';
import { siteHref } from './site-url.ts';
import './open-reading-shell.tsx';
import './open-section-frame.tsx';
import '../islands/open-page-rail.ts';
import '../islands/open-registry-lookup.tsx';
import { PageRailOutline } from './open-page-rail-outline.tsx';
import { sourceLineStamp } from '../data/version.ts';
import {
  projectPackages,
  renderPackageExportsHtml,
  type ApiPackageItem,
} from './reference-data.ts';

const copy = {
  en: {
    breadcrumb: 'API Reference',
    allPackages: 'All packages',
    lookupLabel: 'Find an exported symbol',
    lookupExample: 'definePage',
    lookupHint: 'Filter symbols exported by this package.',
    lookupSubmit: 'Find',
    lookupFallback:
      'Filtering needs JavaScript. Every export in this package is listed below; use your browser’s Find to jump to a name.',
    keyboardHint:
      'Use Page Up or Page Down to read and ↑ or ↓ to select an export. Tab reaches long signatures, notes and links. Use ← or → to read across a signature and Esc to return to the list. Turn on “Scroll this list with the page” to browse without a separate scrollbar.',
    exportsIndex: '01 / exported symbols',
    exportsTitle: 'Public exports',
    exportsCopy: 'Signatures and paths follow the source version shown above.',
    changelogLabel: 'See published versions in the changelog',
    requiredLabel: 'required',
    optionalLabel: 'optional',
    railExports: 'Exports',
    railPackages: 'Other packages',
    packagesNavLabel: 'Packages',
  },
  zh: {
    breadcrumb: 'API 参考',
    allPackages: '全部包总览',
    lookupLabel: '查找导出的符号',
    lookupExample: 'definePage',
    lookupHint: '在当前包的导出符号中筛选。',
    lookupSubmit: '查找',
    lookupFallback:
      '交互式筛选需要 JavaScript。下方已列出本包全部导出项；可使用浏览器的页内查找定位名称。',
    keyboardHint:
      '用 Page Up 或 Page Down 翻页，用 ↑ 或 ↓ 选择导出项。按 Tab 进入长签名、说明或链接，用 ← 或 → 横向阅读签名，按 Esc 返回列表。打开“随页面滚动此列表”可用页面的滚动条浏览。',
    exportsIndex: '01 / 导出符号',
    exportsTitle: '公开导出',
    exportsCopy: '签名和路径取自上方标明的源码版本。展开条目可查看英文源码说明和参数选项。',
    changelogLabel: '在更新日志中查看已发布版本',
    requiredLabel: '必填',
    optionalLabel: '可选',
    railExports: '导出列表',
    railPackages: '其他包',
    packagesNavLabel: '包列表',
  },
} as const;

export type PackageReferencePageProps = {
  metadata: { breadcrumb: string; title: string; lede: string };
  railItems: Array<{ id: string; href: string; label: string; depth: string }>;
  allPackagesLabel: string;
  allPackagesHref: string;
  packagesNavLabel: string;
  pkg: ApiPackageItem;
  siblingPackages: Array<{
    id: string;
    name: string;
    href: string;
    ariaCurrent?: string;
    className: string;
  }>;
  lookupLabel: string;
  lookupExample: string;
  lookupHint: string;
  lookupSubmit: string;
  lookupAction: string;
  lookupFallback: string;
  keyboardHint: string;
  exportsIndex: string;
  exportsTitle: string;
  exportsCopy: string;
  changelogLabel: string;
  changelogHref: string;
  exportsHtml: TrustedHtml;
  locale: string;
};

export function PackageReferencePage(props: PackageReferencePageProps) {
  return (
    <div class='page-reference text-foreground' data-registry='reference' data-pagefind-body>
      <open-reading-shell meta rail footer metadata={props.metadata} locale={props.locale}>
        <div slot='rail'>
          <PageRailOutline items={props.railItems} locale={props.locale} />
        </div>
        <nav
          class='mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm'
          aria-label={props.packagesNavLabel}
        >
          <a class='text-primary underline underline-offset-4' href={props.allPackagesHref}>
            ← {props.allPackagesLabel}
          </a>
          {props.siblingPackages.map((item) => (
            <a
              key={item.id}
              href={item.href}
              aria-current={item.ariaCurrent}
              class={item.className}
            >
              {item.name}
            </a>
          ))}
        </nav>
        <p class='mt-0 mb-3 text-sm text-muted-foreground'>{props.pkg.notes}</p>
        <p class='mt-0 mb-5 font-mono text-xs text-muted-foreground'>{props.pkg.subpaths}</p>
        <open-registry-lookup
          label={props.lookupLabel}
          example={props.lookupExample}
          submit={props.lookupSubmit}
          hint={props.lookupHint}
          action={props.lookupAction}
          fallback={props.lookupFallback}
        ></open-registry-lookup>
        <open-section-frame>
          <span slot='index'>{props.exportsIndex}</span>
          <span slot='title'>{props.exportsTitle}</span>
          <span slot='copy'>
            {props.exportsCopy}{' '}
            <a class='text-primary underline underline-offset-4' href={props.changelogHref}>
              {props.changelogLabel}
            </a>
          </span>
          <div class='border-t border-border' id='api-reference'>
            <p id='export-keyboard-hint' class='mb-4 max-w-[66ch] text-sm text-muted-foreground'>
              {props.keyboardHint}
            </p>
            <div class='ref-groups' innerHTML={props.exportsHtml} trustedHtml></div>
          </div>
        </open-section-frame>
      </open-reading-shell>
    </div>
  );
}

export function packageReferenceHead(pkgId: string, locale?: string) {
  const resolved: SiteLocale = contentLocale(locale ?? 'en');
  const packages = projectPackages(resolved);
  const pkg = packages.find((item) => item.id === pkgId);
  if (!pkg) throw new Error(`reference: unknown package '${pkgId}'`);
  return siteHead({
    route: `/reference/${pkgId}`,
    locale: resolved,
    title: `${pkg.name} — ${copy[resolved].breadcrumb}`,
    description: pkg.copy,
  });
}

export function projectPackageReferenceProps(
  pkgId: string,
  locale?: string,
): PackageReferencePageProps {
  const resolved: SiteLocale = contentLocale(locale ?? 'en');
  const t = copy[resolved];
  const packages = projectPackages(resolved);
  const pkg = packages.find((item) => item.id === pkgId);
  if (!pkg) throw new Error(`reference: unknown package '${pkgId}'`);
  return {
    metadata: {
      breadcrumb: t.breadcrumb,
      title: pkg.name,
      lede: `${pkg.copy} (${sourceLineStamp(resolved)})`,
    },
    railItems: [{ id: 'api-reference', href: '#api-reference', label: t.railExports, depth: '2' }],
    allPackagesLabel: t.allPackages,
    allPackagesHref: siteHref('/reference', resolved),
    packagesNavLabel: t.packagesNavLabel,
    pkg,
    siblingPackages: packages.map((item) => ({
      id: item.id,
      name: item.name,
      href: item.exportsHref,
      ariaCurrent: item.id === pkgId ? 'page' : undefined,
      className:
        item.id === pkgId
          ? 'rounded-md bg-primary/10 px-2.5 py-1 font-mono text-xs font-semibold text-primary no-underline'
          : 'rounded-md border border-border px-2.5 py-1 font-mono text-xs text-muted-foreground no-underline hover:border-primary/40 hover:text-foreground',
    })),
    lookupLabel: t.lookupLabel,
    lookupExample: pkgId === 'protocol' ? 'ActionResult' : t.lookupExample,
    lookupHint: t.lookupHint,
    lookupSubmit: t.lookupSubmit,
    lookupAction: `${siteHref(`/reference/${pkgId}`, resolved)}#api-reference`,
    lookupFallback: t.lookupFallback,
    keyboardHint: t.keyboardHint,
    exportsIndex: t.exportsIndex,
    exportsTitle: t.exportsTitle,
    exportsCopy: t.exportsCopy,
    changelogLabel: t.changelogLabel,
    changelogHref: siteHref('/changelog', resolved),
    exportsHtml: trustedHtml(
      renderPackageExportsHtml(pkgId, resolved, {
        requiredLabel: t.requiredLabel,
        optionalLabel: t.optionalLabel,
      }),
    ),
    locale: resolved,
  };
}
