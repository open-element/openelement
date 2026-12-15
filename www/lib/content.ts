import { HOME_COUNTER_FIGURE_PLACEHOLDERS } from '../app/data/home-measurements.ts';
import {
  articleCollections,
  projectArticle,
  type CollectionEntry,
} from '../content-collections.ts';
import type { ArticleCollectionName } from './article-collection-routes.ts';
import { renderSiteArticles } from './markdown.ts';
import { relative, join } from 'node:path';
import { createInstallCommand } from '@openelement/create/install-command';
import { quickstartCommandCount } from './quickstart.ts';
import { readdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Resolve the site's computed-placeholder set in authored Markdown.
 *
 * `{{INSTALL_COMMAND}}` is the create CLI's canonical install command (#1414):
 * the guides interpolate it instead of copying flags, so the documented
 * command cannot drift from the one the CLI prints. The published example uses
 * the project name the guides' own next line (`cd my-app`) refers to.
 *
 * `{{PACKAGE_COUNT}}` is the number of packages the release record carries
 * (docs/release/release-state.json `packages`), so a hand-written count cannot
 * go stale the way the "4 packages" gate table did when the surface grew. The
 * placeholder is locale-neutral (a digit); the surrounding noun stays authored
 * text. Read once per process and fail-closed: a placeholder must never
 * silently render as a stale or empty number.
 *
 * `{{UI_COMPONENT_COUNT}}` is the `@openelement/ui` component count, read from
 * the package's own generated manifest (packages/ui/src/generated-manifest.json
 * `declarations`): the design-system page's "ten reusable Web Components"
 * outlived the retirement sweep that left six, and a count with a manifest
 * owner cannot drift again.
 *
 * Resolution lives in the content loader — the one seam every consumer of
 * authored content goes through (the data generator, nav/sitemap/RSS emitters,
 * and the content tests) — so a placeholder can never reach a generated module,
 * an emitted artifact, or a test. Each string has exactly one owner
 * (packages/create/src/install-command.ts, the release record, and the ui
 * manifest), and www/tools/generate-install-command.ts fails the build when a
 * display copy of the command drifts from it.
 */
function releasePackageCount(): number {
  const path = fileURLToPath(new URL('../../docs/release/release-state.json', import.meta.url));
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { packages?: unknown };
  if (!Array.isArray(parsed.packages) || parsed.packages.length === 0) {
    throw new Error(
      `content placeholders: ${path} carries no packages array — ` +
        'the package count cannot be derived.',
    );
  }
  return parsed.packages.length;
}

/**
 * The `@openelement/ui` component surface: the declarations the package's own
 * generated manifest carries. It is the ONE count site copy may print — the
 * design-system page claimed "ten reusable Web Components" while the manifest
 * declared six (open-button, open-input, open-theme-toggle, open-code-block,
 * open-dialog, open-dropdown), and a hand-written number cannot be checked
 * against anything. Fail closed: a manifest without declarations throws
 * instead of rendering a zero.
 */
function uiComponentCount(): number {
  const path = fileURLToPath(
    new URL('../../packages/ui/src/generated-manifest.json', import.meta.url),
  );
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
    packageName?: unknown;
    declarations?: unknown;
  };
  if (parsed.packageName !== '@openelement/ui' || !Array.isArray(parsed.declarations)) {
    throw new Error(
      `content placeholders: ${path} is not the ui package manifest — ` +
        'the component count cannot be derived.',
    );
  }
  if (parsed.declarations.length === 0) {
    throw new Error(
      `content placeholders: ${path} declares no components — ` +
        'the component count cannot be derived.',
    );
  }
  return parsed.declarations.length;
}

export const CONTENT_PLACEHOLDERS: Readonly<Record<string, string>> = {
  ...HOME_COUNTER_FIGURE_PLACEHOLDERS,
  '{{INSTALL_COMMAND}}': createInstallCommand('my-app'),
  '{{PACKAGE_COUNT}}': String(releasePackageCount()),
  '{{UI_COMPONENT_COUNT}}': String(uiComponentCount()),
  // The quickstart sequence's length, parsed from getting-started's Install
  // fence (lib/quickstart.ts, whose first step is the canonical install command
  // above): the guides' count sentences read it instead of restating it, and
  // check:install-command holds the fence's own prose count to the same number.
  '{{QUICKSTART_COMMAND_COUNT}}': String(quickstartCommandCount()),
};

function resolveContentPlaceholders(text: string): string {
  let resolved = text;
  for (const [token, value] of Object.entries(CONTENT_PLACEHOLDERS)) {
    if (resolved.includes(token)) resolved = resolved.replaceAll(token, value);
  }
  return resolved;
}

/** Read once per generation. Reject missing documents and unexpected nested paths. */
export async function loadCollections(root: string) {
  const articles = await renderSiteArticles(
    [relative(process.cwd(), root).replaceAll('\\', '/') + '/**/*.md'],
    resolveContentPlaceholders,
  );
  const collections = {} as Record<ArticleCollectionName | 'blog', CollectionEntry[]>;
  for (const name of [...Object.keys(articleCollections), 'blog'] as (keyof typeof collections)[]) {
    const directory = name === 'blog' ? name : 'docs/' + name;
    const files = await readdir(join(root, directory));
    collections[name] = files
      .filter((file) => /\.mdx?$/.test(file))
      .sort()
      .map((file) => {
        const stem = file.replace(/\.md$/, '');
        const path = '/' + directory + '/' + stem;
        const article = articles.get(path);
        if (!article) throw Error('Missing Oros article: ' + path);
        articles.delete(path);
        return projectArticle(name, article, stem);
      });
  }
  if (articles.size) throw Error('Unmapped Oros articles: ' + [...articles.keys()].join(', '));
  return collections;
}

export function writeCollectionDataModule(name: string, entries: CollectionEntry[]): string {
  return [
    `// Auto-generated by tools/generate-site-content-data.ts from collection:${name} - do not edit`,
    "import type { CollectionEntry as GeneratedCollectionEntry } from '../../content-collections.ts';",
    'export type { GeneratedCollectionEntry };',
    `export const pages: GeneratedCollectionEntry[] = ${JSON.stringify(entries, null, 2)};`,
    '',
    'export function getPage(slug: string, locale?: string): GeneratedCollectionEntry | undefined {',
    '  return pages.find((page) => page.slug === slug && (locale === undefined || page.locale === locale));',
    '}',
    '',
  ].join('\n');
}
