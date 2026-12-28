import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicUrlPath } from './navigation.ts';

const root = fileURLToPath(new URL('./', import.meta.url));
const labels = {
  en: {
    Start: 'Start',
    Core: 'Core',
    Guides: 'Guides',
    Blog: 'Blog',
    Reference: 'Reference',
    Project: 'Project',
  },
  zh: {
    Start: '开始',
    Core: '核心',
    Guides: '指南',
    Blog: '博客',
    Reference: '参考',
    Project: '项目',
  },
};
type Group = keyof typeof labels.en;

export function classifySitePath(path: string): {
  group: Group;
  destination: string;
  archived: boolean;
} {
  const slug = path.replace(/\.zh$/, '').replace(/^\//, '');
  const first = slug.split('/')[0];
  const groups: Record<string, Group> = {
    start: 'Start',
    core: 'Core',
    guides: 'Guides',
    blog: 'Blog',
    reference: 'Reference',
  };
  // The manual landing at /docs/ is authored as Markdown and rendered through
  // Oros, like every other documentation page.
  if (slug === 'docs') return { group: 'Start', destination: 'docs', archived: false };
  // The blog's historical `/guides/updates/...` URL moved to `/blog/...` in
  // the old-site IA; keep the article in the Blog sidebar group.
  if (slug === 'a-clearer-open-element-site')
    return { group: 'Blog', destination: 'blog/a-clearer-open-element-site', archived: false };
  if (first && groups[first]) return { group: groups[first]!, destination: slug, archived: false };
  if (!slug.includes('/'))
    return { group: 'Guides', destination: 'guides/updates/' + slug, archived: false };
  return { group: 'Guides', destination: 'guides/migration/beta2/' + slug, archived: true };
}

export function mapSitePath(path: string, lang: string): string {
  return (lang === 'zh' ? '/zh' : '') + '/' + classifySitePath(path).destination;
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : entry.name.endsWith('.md') ? [path] : [];
  });
}

export function siteNavigation() {
  const result: Record<string, { group: string; label: string; href: string }[]> = {
    en: [],
    zh: [],
  };
  for (const [directory, archived] of [
    [join(root, 'content'), false],
    [join(root, '../content/docs'), true],
    [join(root, '../content/blog'), false],
  ] as const) {
    for (const file of walk(directory).sort()) {
      const lang = file.endsWith('.zh.md') ? 'zh' : 'en';
      const path = '/' + relative(directory, file).split(sep).join('/').replace(/\.md$/, '');
      // The /docs/ manual landing is reachable from the top nav; keep it out
      // of the chapter sidebar (the old sidebar had no Documentation row).
      if (!archived && path === '/docs') continue;
      const { group } = classifySitePath(path);
      const source = readFileSync(file, 'utf8');
      const title = /^title:\s*['"]?(.+?)['"]?\s*$/m.exec(source)?.[1] ?? file;
      result[lang]!.push({
        group: archived ? (lang === 'zh' ? 'Beta 2 归档' : 'Beta 2 archive') : labels[lang][group],
        label: title,
        href: publicUrlPath(mapSitePath(path, lang)),
      });
    }
  }
  for (const lang of ['en', 'zh'] as const) {
    result[lang].push({
      group: labels[lang].Reference,
      label: lang === 'zh' ? 'API 参考' : 'API Reference',
      href: (lang === 'zh' ? '/zh' : '') + '/reference/',
    });
    result[lang].push(
      ...['element', 'router'].map((name) => ({
        group: labels[lang].Reference,
        label: name === 'element' ? 'Element API' : 'Router API',
        href: (lang === 'zh' ? '/zh' : '') + '/reference/' + name + '/',
      })),
    );
    result[lang].push({
      group: labels[lang].Reference,
      label: lang === 'zh' ? '错误代码' : 'Error codes',
      href: (lang === 'zh' ? '/zh' : '') + '/errors/',
    });
    // The old sidebar's PROJECT group, in its old reading order.
    result[lang].push(
      ...[
        {
          label: lang === 'zh' ? '路线图' : 'Roadmap',
          href: (lang === 'zh' ? '/zh' : '') + '/roadmap/',
        },
        {
          label: lang === 'zh' ? '更新日志' : 'Changelog',
          href: (lang === 'zh' ? '/zh' : '') + '/changelog/',
        },
        {
          label: lang === 'zh' ? '贡献指南' : 'Contributing',
          href: (lang === 'zh' ? '/zh' : '') + '/contributing/',
        },
      ].map((item) => ({ group: labels[lang].Project, ...item })),
    );
    const order = Object.values(labels[lang]);
    const rank = (group: string) => (order.includes(group) ? order.indexOf(group) : order.length);
    const projectRank = (href: string) =>
      href.endsWith('/roadmap/')
        ? 0
        : href.endsWith('/changelog/')
          ? 1
          : href.endsWith('/contributing/')
            ? 2
            : 9;
    result[lang].sort(
      (a, b) =>
        rank(a.group) - rank(b.group) ||
        (a.group === labels[lang].Project
          ? projectRank(a.href) - projectRank(b.href)
          : a.label.localeCompare(b.label, lang)),
    );
  }
  return result;
}

export function historicalText(text: string): string {
  const values: Record<string, string> = {
    OPENELEMENT_VERSION: '1.0.0-beta.2',
    INSTALL_COMMAND: 'npm create @openelement@1.0.0-beta.2 my-app',
    SOURCE_LINE_NOTE: 'Archived Beta 2 instructions. See the Beta 3 migration guide.',
    QUICKSTART_COMMAND_COUNT: '3',
    PACKAGE_COUNT: '6',
    UI_COMPONENT_COUNT: 'the Beta 2 component library',
    HOME_COUNTER_DATE: 'the Beta 2 release',
    HOME_COUNTER_RAW: 'historical',
    HOME_COUNTER_GZIP: 'historical',
  };
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => values[key] ?? match);
}
