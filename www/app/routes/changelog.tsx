import type { PageProps } from '@openelement/router';
import type { TrustedHtml } from '@openelement/element';
import '../components/wa-button.ts';
import { renderWaButton } from '../site-ui/web-awesome-ssr.ts';
import { siteHead } from '#site-ui/head.ts';
import { contentLocale } from '#site-ui/i18n.ts';
import { siteHref } from '#site-ui/site-url.ts';
import '#site-ui/open-reading-shell.tsx';
import { OPENELEMENT_VERSION } from '../data/version.ts';
import { releaseStatus } from '../data/release-status.ts';

export const meta = { section: '', label: 'Changelog', order: 20 };

const releaseNotesUrl = 'https://github.com/open-element/openelement/releases';

const registryStateUrl =
  'https://github.com/open-element/openelement/blob/main/docs/release/release-state.json';

const content = {
  en: {
    title: 'Changelog',
    description:
      'See what changed in past releases and check which versions are available on npm and in the source checkout.',
    npmTitle: 'npm dist-tags',
    observedColumn: 'Build observation',
    snapshotColumn: 'Historical snapshot',
    npmNote:
      'Packages can receive a tag at different times, and tags can point back to an earlier version. Run the command below to check live starter tags.',
    sourceTitle: 'Source checkout',
    sourceNote:
      'The guides follow this checkout. If your installed version differs, build the starter from source to try the examples.',
    changesLabel: 'Read the changes in this checkout',
    previewLabel: 'Preview the source checkout',
    previewHref:
      'https://github.com/open-element/openelement/blob/main/README.md#preview-the-source-checkout',
    stateLabel: 'Registry snapshot',
    historyLabel: 'Read release notes and breaking changes on GitHub',
    onThisPage: 'On this page',
    guide: 'Getting Started',
    roadmap: 'Roadmap',
  },
  zh: {
    title: '更新日志',
    description: '查看各次发布的变更，以及 npm 已发布版本和当前源码版本。',
    npmTitle: 'npm 发布标签',
    observedColumn: '构建时观测',
    snapshotColumn: '历史快照',
    npmNote:
      '各个包的标签更新时间可能不同，同一标签也可能回退到旧版。运行下面的命令，查看脚手架实时 npm 标签。',
    sourceTitle: '当前源码',
    sourceNote:
      '指南示例对应这里的源码版本。如果本地安装的版本不同，请从源码构建起步项目来运行示例。',
    changesLabel: '查看当前源码的变更记录',
    previewLabel: '预览当前源码',
    previewHref: 'https://github.com/open-element/openelement/blob/main/README.zh.md#预览当前源码',
    stateLabel: 'npm 注册表快照',
    historyLabel: '在 GitHub 查看发布说明和破坏性变更',
    onThisPage: '本页目录',
    guide: '快速开始',
    roadmap: '路线图',
  },
};

export function PageChangelog(props: {
  title: string;
  description: string;
  npmTitle: string;
  npmNote: string;
  observedLabel: string;
  snapshotColumn: string;
  historyDate: string;
  packages: Array<{
    name: string;
    href: string;
    observedTags: string;
    historicalTags: string;
  }>;
  sourceTitle: string;
  sourceVersion: string;
  sourceNote: string;
  previewHref: string;
  changesLabel: string;
  changesHref: string;
  previewLabel: string;
  stateLabel: string;
  historyLabel: string;
  historyHref: string;
  onThisPage: string;
  stateHref: string;
  guideButtonHtml: TrustedHtml;
  roadmapButtonHtml: TrustedHtml;
  locale: string;
}) {
  return (
    <div class='page-changelog' data-pagefind-body>
      <open-reading-shell meta footer locale={props.locale}>
        <div slot='meta'>
          <h1 class='m-0 font-sans text-[clamp(2.1rem,4.6vw,3.4rem)] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance text-foreground'>
            {props.title}
          </h1>
          <p class='mt-4 max-w-[640px] text-[clamp(var(--text-base),1.4vw,var(--text-xl))] leading-[1.65] text-muted-foreground'>
            {props.description}
          </p>
          <a
            class='inline-flex min-h-8 items-center text-primary underline underline-offset-4'
            href={props.historyHref}
          >
            {props.historyLabel}
          </a>
          <nav class='mt-2 flex flex-wrap gap-x-6' aria-label={props.onThisPage}>
            <a
              class='inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4'
              href='#published'
            >
              {props.npmTitle}
            </a>
            <a
              class='inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4'
              href='#source'
            >
              {props.sourceTitle}
            </a>
          </nav>
        </div>
        <section id='published' class='mb-10 pt-6' tabindex='-1'>
          <h2 class='mb-3 text-2xl font-extrabold text-foreground'>{props.npmTitle}</h2>
          <p class='mb-2 text-muted-foreground'>{props.observedLabel}</p>
          <p class='mb-4 text-muted-foreground'>
            {props.snapshotColumn} <time dateTime={props.historyDate}>{props.historyDate}</time>
          </p>
          <ul class='mb-4 max-w-[480px] divide-y divide-border border-y border-border'>
            {props.packages.map((pkg) => (
              <li
                key={pkg.name}
                class='flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 font-mono text-sm'
              >
                <a class='wrap-anywhere text-primary underline' href={pkg.href}>
                  {pkg.name}
                </a>
                <span class='w-full text-xs text-muted-foreground'>
                  <span class='block' data-observed-tags>
                    {pkg.observedTags}
                  </span>
                  <span class='block' data-historical-tags>
                    {pkg.historicalTags}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p class='mb-2 leading-relaxed text-muted-foreground'>{props.npmNote}</p>
          <pre class='max-w-[480px] overflow-auto rounded-md border border-border bg-muted p-3 font-mono text-sm text-foreground'>
            <code>npm view @openelement/create dist-tags</code>
          </pre>
          <a class='mt-3 inline-block text-primary underline' href={props.stateHref}>
            {props.stateLabel}
          </a>
        </section>
        <section id='source' class='mb-10 pt-6' tabindex='-1'>
          <h2 class='mb-3 text-2xl font-extrabold text-foreground'>{props.sourceTitle}</h2>
          <p class='mb-2 font-mono text-lg font-bold text-foreground'>{props.sourceVersion}</p>
          <p class='mb-3 leading-relaxed text-muted-foreground'>{props.sourceNote}</p>
          <a class='text-primary underline' href={props.previewHref}>
            {props.previewLabel}
          </a>
          <a class='block w-fit py-2 text-primary underline' href={props.changesHref}>
            {props.changesLabel}
          </a>
        </section>
        <div slot='footer' class='flex flex-wrap justify-between gap-3 border-t border-border pt-4'>
          <span innerHTML={props.guideButtonHtml} trustedHtml></span>
          <span innerHTML={props.roadmapButtonHtml} trustedHtml></span>
        </div>
      </open-reading-shell>
    </div>
  );
}

export const head = ({ locale }: PageProps) => {
  const resolved = contentLocale(locale ?? 'en');
  return siteHead({ route: '/changelog', locale: resolved, ...content[resolved] });
};

function projectPageChangelogProps({ locale }: { locale: string }) {
  const resolved = contentLocale(locale ?? 'en');
  const copy = content[resolved];
  const { historyDate, observedLabel, packages } = releaseStatus(resolved);
  return {
    ...copy,
    historyDate,
    observedLabel,
    packages: packages.map((pkg) => ({
      name: pkg.name,
      href: pkg.href,
      observedTags: `${copy.observedColumn} · latest ${pkg.latest} · alpha ${pkg.alpha}`,
      historicalTags: `${copy.snapshotColumn} · latest ${pkg.historicLatest} · alpha ${pkg.historicAlpha}`,
    })),
    sourceVersion: OPENELEMENT_VERSION,
    stateHref: registryStateUrl,
    historyHref: releaseNotesUrl,
    changesHref: 'https://github.com/open-element/openelement/blob/main/CHANGELOG.md',
    guideButtonHtml: renderWaButton(copy.guide, {
      href: siteHref('/guide/getting-started', resolved),
      variant: 'neutral',
      appearance: 'outlined',
      size: 'small',
    }),
    roadmapButtonHtml: renderWaButton(copy.roadmap, {
      href: siteHref('/roadmap', resolved),
      variant: 'neutral',
      appearance: 'outlined',
      size: 'small',
    }),
    locale: resolved,
  };
}

export default function PageChangelogRoute({ locale }: PageProps) {
  const props = projectPageChangelogProps({ locale });
  return <PageChangelog {...props} />;
}
