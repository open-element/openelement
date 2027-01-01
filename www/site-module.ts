import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NavItem } from './navigation.ts';
import { siteNavigation } from './site.ts';

const root = fileURLToPath(new URL('./', import.meta.url));

/** The shared server chrome module imported by generated page modules. */
export const SITE_HTML = join(root, 'site-html.tsx');
/** The static IA page components imported by generated static page modules. */
export const SITE_PAGE_COMPONENTS = join(root, 'components/site-pages.tsx');

export function moduleSpecifier(fromFile: string, toFile: string): string {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/');
  return path.startsWith('.') ? path : './' + path;
}

/**
 * Ordered documentation sidebar groups. Blog lives in the header and footer;
 * the docs sidebar has no BLOG group, so it is filtered here once for every
 * generated page family.
 */
export function navGroups(lang: string, path = ''): { group: string; items: NavItem[] }[] {
  const groups = new Map<string, NavItem[]>();
  for (const item of siteNavigation()[lang] ?? []) {
    if (item.group === 'Blog' || item.group === '博客') continue;
    const list = groups.get(item.group) ?? [];
    list.push({
      group: item.group,
      label: item.label,
      href: item.href,
      ...(item.href === path ? { current: 'page' as const } : {}),
    });
    groups.set(item.group, list);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

export interface ServerPageModuleSpec {
  /** The default-exported page component name. */
  readonly componentName: 'DocumentPage' | 'ReferencePage' | 'StaticPage' | 'NotFoundDocument';
  /** Import statements (one per line). */
  readonly imports: readonly string[];
  readonly head: unknown;
  /** Optional `const props = ...;` object source. */
  readonly propsSource?: string;
  /** The returned JSX expression, e.g. `<DocShell {...props} />`. */
  readonly render: string;
}

/** Serialize a props object into TS source with explicit trusted HTML values. */
export function propsSource(
  props: Readonly<Record<string, unknown>>,
  trusted: Readonly<Record<string, string>> = {},
): string {
  const entries = Object.entries(props)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`);
  for (const [name, value] of Object.entries(trusted)) {
    entries.push(`${JSON.stringify(name)}: trustedHtml(${JSON.stringify(value)})`);
  }
  return `{ ${entries.join(', ')} }`;
}

/** Write a generated server page module only when its source changes. */
export async function writeServerPageModule(
  moduleId: string,
  spec: ServerPageModuleSpec,
): Promise<void> {
  const source = [
    ...spec.imports,
    'export const head = ' + JSON.stringify(spec.head) + ';',
    `export default function ${spec.componentName}() {`,
    ...(spec.propsSource === undefined ? [] : ['  const props = ' + spec.propsSource + ';']),
    `  return ${spec.render};`,
    '}',
    '',
  ].join('\n');
  const previous = await readFile(moduleId, 'utf8').catch(() => undefined);
  if (previous !== source) await writeFile(moduleId, source);
}
