/**
 * The site's static information-architecture pages, generated as direct server
 * page modules: `/blog/`, `/changelog/`, `/contributing/`, `/roadmap/`,
 * `/reference/`, `/errors/` and the localized 404 documents.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { buildArticles } from '@openelement/oros/generator';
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
import { OROS_RELEASE, SITE_RELEASE } from './releases.ts';
import { parseChangelog } from './changelog.ts';
import { errorGuide } from './error-guide.ts';
import {
  moduleSpecifier,
  navGroups,
  propsSource,
  SITE_HTML,
  SITE_PAGE_COMPONENTS,
  writeServerPageModule,
} from './site-module.ts';

const root = fileURLToPath(new URL('./', import.meta.url));
const CHANGELOG = join(root, '..', 'CHANGELOG.md');

interface PageSpec {
  /** Route path without the locale prefix and without a trailing slash. */
  route: string;
  title: { en: string; zh: string };
  description: { en: string; zh: string };
  lede: { en: string; zh: string };
  sectionLabel: { en: string; zh: string };
  /** Repository-relative source that generates this synthetic page. */
  sourcePath: string;
  component:
    | 'BlogIndex'
    | 'ChangelogPage'
    | 'ContributingPage'
    | 'RoadmapPage'
    | 'ReferenceIndexPage'
    | 'ErrorsHubPage';
  outline: readonly OutlineItem[];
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
    sourcePath: 'www/components/site-pages.tsx',
    component: 'BlogIndex',
    outline: [],
  },
  {
    route: '/changelog',
    title: { en: 'Changelog', zh: '更新日志' },
    description: {
      en: `What ships in openElement ${SITE_RELEASE}: direct page modules, native components, Oros ${OROS_RELEASE} and the documentation site.`,
      zh: `openElement ${SITE_RELEASE} 的内容：直接页面模块、原生组件、Oros ${OROS_RELEASE} 与文档站点。`,
    },
    lede: {
      en: 'Release notes for the current openElement version line.',
      zh: '当前 openElement 版本线的发行说明。',
    },
    sectionLabel: { en: 'Project', zh: '项目' },
    sourcePath: 'www/components/site-pages.tsx',
    component: 'ChangelogPage',
    outline: [{ id: `version-${SITE_RELEASE}`, label: SITE_RELEASE, level: 2 }],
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
    sourcePath: 'www/components/site-pages.tsx',
    component: 'ContributingPage',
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
    sourcePath: 'www/components/site-pages.tsx',
    component: 'RoadmapPage',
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
    sourcePath: 'www/components/site-pages.tsx',
    component: 'ReferenceIndexPage',
    outline: [
      { id: 'browse-the-api', label: 'Browse the API', level: 2 },
      { id: 'public-surface', label: 'Public surface', level: 2 },
    ],
  },
  {
    route: '/errors',
    title: { en: 'Error codes & troubleshooting', zh: '错误代码与排查' },
    description: {
      en: 'Anchored troubleshooting guide for every openElement compiler, CLI, build and runtime diagnostic code, with cause, fix and before/after examples.',
      zh: '为每个 openElement 编译器、CLI、构建与运行时诊断代码提供稳定锚点、原因、修复和前后示例的排查指南。',
    },
    lede: {
      en: 'Every diagnostic code with a permanent anchor, a cause, a fix and before/after examples for the most common Beta 4 failures.',
      zh: '每个诊断代码都有永久锚点、原因与修复，并为常见 Beta 4 问题提供修复前后示例。',
    },
    sectionLabel: { en: 'Reference', zh: '参考' },
    sourcePath: 'www/error-guide.ts',
    component: 'ErrorsHubPage',
    outline: [],
  },
];

const OUTLINE_LABELS: Record<string, string> = {
  'development-setup': '开发环境',
  'before-a-pull-request': '提交 PR 之前',
  'where-to-help': '可以帮忙的地方',
  today: '现在可用',
  'how-we-build': '设计取舍',
  'out-of-scope': '当前不在范围内',
  'browse-the-api': '浏览 API',
  'public-surface': '公开表面',
};

async function renderLatestChangelog(entries: readonly { version: string; markdown: string }[]) {
  const latest = entries[0]!;
  const dir = join(root, '.openElement');
  await mkdir(dir, { recursive: true });
  const source = `---\ntitle: ${JSON.stringify(latest.version)}\n---\n\n${latest.markdown}\n`;
  const file = join(dir, 'changelog-latest.md');
  await writeFile(file, source);
  const [article] = await buildArticles([file], {
    mdx: false,
    reservedIds: ['page-outline'],
    language: () => 'en',
    sectionAnchor: (_lang, heading) => `Link to “${heading}”`,
  });
  return article?.html ?? '';
}

export function sitePages(): OpenElementAdapter {
  return {
    name: 'site-pages',
    async virtualRoutes(ctx) {
      const dir = join(ctx.root, '.openElement/site-pages');
      await mkdir(dir, { recursive: true });
      ctx.addWatchFile(CHANGELOG);
      const entries = parseChangelog(await readFile(CHANGELOG, 'utf8'));
      const latestHtml = await renderLatestChangelog(entries);
      const history = entries.map((entry) => ({ version: entry.version }));
      const routes = [];
      for (const lang of ['en', 'zh']) {
        const zh = isZhLang(lang);
        for (const page of PAGES) {
          const routePath = (zh ? '/zh' : '') + page.route;
          const path = publicUrlPath(routePath);
          const alternate = alternateSitePath(path);
          const title = page.title[zh ? 'zh' : 'en'];
          const lede = page.lede[zh ? 'zh' : 'en'];
          const description = page.description[zh ? 'zh' : 'en'];
          const guide = page.component === 'ErrorsHubPage' ? errorGuide(lang) : undefined;
          const outline = guide
            ? guide.outline
            : page.outline.map((item) => ({
                ...item,
                label: zh ? (OUTLINE_LABELS[item.id] ?? item.label) : item.label,
              }));
          const extraProps: Record<string, unknown> =
            page.component === 'ChangelogPage' ? { history } : {};
          const trusted: Record<string, string> = guide
            ? { errorGuideHtml: guide.html }
            : page.component === 'ChangelogPage'
              ? { latestHtml }
              : {};
          const props = propsSource(
            {
              lang,
              path,
              alternate,
              title,
              lede,
              metaLine: zh ? `版本 ${SITE_RELEASE}` : `Version ${SITE_RELEASE}`,
              sectionLabel: page.sectionLabel[zh ? 'zh' : 'en'],
              sectionHref: sectionHref(page.route + '/', lang),
              navGroups: navGroups(lang, path),
              headerItems: headerNavItems(lang, path),
              rail: railItems(outline, lang),
              showRail: outline.length > 0,
              showPager: false,
              editHref: editPageHref(page.sourcePath),
              ...extraProps,
            },
            trusted,
          );
          const name = page.route.replace(/^\//, '').replaceAll('/', '-');
          const file = join(dir, lang + '-' + name + '.tsx');
          const imports = [
            ...(Object.keys(trusted).length === 0
              ? []
              : ["import { trustedHtml } from '@openelement/element';"]),
            `import DocShell from ${JSON.stringify(moduleSpecifier(file, SITE_HTML))};`,
            `import { ${page.component} } from ${JSON.stringify(moduleSpecifier(file, SITE_PAGE_COMPONENTS))};`,
          ];
          await writeServerPageModule(file, {
            componentName: 'StaticPage',
            imports,
            head: pageHead({ title, lang, description, path }),
            propsSource: props,
            render: `<DocShell {...props}><${page.component} {...props} /></DocShell>`,
          });
          routes.push({ path: routePath, moduleId: file });
        }
        const notFoundTitle = zh ? '页面未找到' : 'Page not found';
        const notFoundDescription = zh
          ? '你访问的 openElement 页面不存在。请返回文档首页或站点首页。'
          : 'The requested openElement page does not exist. Head back to the documentation or the homepage.';
        const notFoundPath = zh ? '/zh/404' : '/404';
        const notFoundFile = join(dir, `${lang}-404.tsx`);
        await writeServerPageModule(notFoundFile, {
          componentName: 'NotFoundDocument',
          imports: [
            `import { NotFoundPage } from ${JSON.stringify(moduleSpecifier(notFoundFile, SITE_PAGE_COMPONENTS))};`,
          ],
          head: pageHead({
            title: notFoundTitle,
            lang,
            description: notFoundDescription,
            path: notFoundPath,
            error: true,
          }),
          propsSource: propsSource({
            lang,
            headerItems: headerNavItems(lang, notFoundPath),
          }),
          render: '<NotFoundPage {...props} />',
        });
        routes.push({ path: notFoundPath, moduleId: notFoundFile });
      }
      return routes;
    },
  };
}
