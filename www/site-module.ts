import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NavItem } from './navigation.ts';
import { siteNavigation } from './site.ts';

const root = fileURLToPath(new URL('./', import.meta.url));

/** The shared HTML page shell used by every generated direct page module. */
export const HTML_PAGE = join(root, 'components/html-page.tsx');

export function moduleSpecifier(fromFile: string, toFile: string): string {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/');
  return path.startsWith('.') ? path : './' + path;
}

/**
 * Ordered documentation sidebar groups. Blog lives in the header and footer;
 * the docs sidebar has no BLOG group, so it is filtered here once for every
 * generated page family.
 */
export function navGroups(lang: string): { group: string; items: NavItem[] }[] {
  const groups = new Map<string, NavItem[]>();
  for (const item of siteNavigation()[lang] ?? []) {
    if (item.group === 'Blog' || item.group === '博客') continue;
    const list = groups.get(item.group) ?? [];
    list.push({ group: item.group, label: item.label, href: item.href });
    groups.set(item.group, list);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

/** Write a generated page module only when its source changes. */
export async function writeHtmlPageModule(
  moduleId: string,
  body: string,
  head: unknown,
  componentName: 'DocumentPage' | 'ReferencePage' | 'StaticPage',
): Promise<void> {
  const source = [
    "import { trustedHtml } from '@openelement/element';",
    'import HtmlPage from ' + JSON.stringify(moduleSpecifier(moduleId, HTML_PAGE)) + ';',
    'export const head = ' + JSON.stringify(head) + ';',
    `export default function ${componentName}() {`,
    '  const props = { body: trustedHtml(' + JSON.stringify(body) + ') };',
    '  return <HtmlPage {...props} />;',
    '}',
    '',
  ].join('\n');
  const previous = await readFile(moduleId, 'utf8').catch(() => undefined);
  if (previous !== source) await writeFile(moduleId, source);
}
