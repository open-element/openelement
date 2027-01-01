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
} {
  const slug = path.replace(/\.zh$/, '').replace(/^\//, '');
  const groups: Record<string, Group> = {
    start: 'Start',
    core: 'Core',
    guides: 'Guides',
    blog: 'Blog',
    reference: 'Reference',
  };
  // The manual landing at /docs/ is authored as Markdown and rendered through
  // Oros, like every other documentation page.
  if (slug === 'docs') return { group: 'Start', destination: 'docs' };
  const first = slug.split('/')[0];
  if (first && groups[first]) return { group: groups[first]!, destination: slug };
  // Blog articles live in the content/blog collection and keep
  // their /blog/<slug>/ URL.
  if (!slug.includes('/')) return { group: 'Blog', destination: 'blog/' + slug };
  return { group: 'Guides', destination: slug };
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
  const readingOrder: Record<Group, readonly string[]> = {
    Start: ['/start/getting-started/', '/start/tutorial/'],
    Core: ['/core/components/', '/core/routing/'],
    Guides: [
      '/guides/forms/',
      '/guides/styling/',
      '/guides/security/',
      '/guides/deployment/',
      '/guides/interop/',
      '/guides/cli-and-config/',
      '/guides/compare/',
      '/guides/faq/',
    ],
    Blog: [],
    Reference: ['/reference/', '/reference/element/', '/reference/router/', '/errors/'],
    Project: ['/roadmap/', '/changelog/', '/contributing/'],
  };
  const bareHref = (href: string): string => (href.startsWith('/zh/') ? href.slice(3) : href);
  for (const directory of [join(root, 'content')] as const) {
    for (const file of walk(directory).sort()) {
      const lang = file.endsWith('.zh.md') ? 'zh' : 'en';
      const path = '/' + relative(directory, file).split(sep).join('/').replace(/\.md$/, '');
      // The /docs/ manual landing is reachable from the top nav; keep it out
      // of the chapter sidebar in both locales (the old sidebar had no
      // Documentation row).
      if (path === '/docs' || path === '/docs.zh') continue;
      const { group } = classifySitePath(path);
      const source = readFileSync(file, 'utf8');
      const title = /^title:\s*['"]?(.+?)['"]?\s*$/m.exec(source)?.[1] ?? file;
      result[lang]!.push({
        group: labels[lang][group],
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
    const groupByLabel = new Map<string, Group>(
      (Object.entries(labels[lang]) as [Group, string][]).map(([key, label]) => [label, key]),
    );
    const readingRank = (group: Group, href: string) => {
      const items = readingOrder[group];
      const index = items.indexOf(bareHref(href));
      return index === -1 ? items.length : index;
    };
    result[lang].sort(
      (a, b) =>
        rank(a.group) - rank(b.group) ||
        (() => {
          const group = groupByLabel.get(a.group);
          const other = groupByLabel.get(b.group);
          if (!group || group !== other) return 0;
          return readingRank(group, a.href) - readingRank(group, b.href);
        })() ||
        a.label.localeCompare(b.label, lang),
    );
  }
  return result;
}
