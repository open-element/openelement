import { manifest } from '@openelement/ui/manifest';
import { HOME_COUNTER_FIGURE_PLACEHOLDERS } from '../app/data/home-measurements.ts';
import { collectionNames, type ArticleCollectionName } from './article-collection-routes.ts';
import { renderSiteArticles, projectArticle, type CollectionEntry } from './markdown.ts';
import { relative } from 'node:path';
import { QUICKSTART_INSTALL_COMMAND, quickstartCommandCount } from './quickstart.ts';
import { PACKAGE_COUNT } from '../app/data/_generated-release-line.ts';

// The UI package supplies packages/ui/src/generated-manifest.json.
function uiComponentCount(): number {
  if (manifest.packageName !== '@openelement/ui' || !manifest.declarations.length)
    throw Error('content placeholders: expected UI component declarations');
  return manifest.declarations.length;
}

export const CONTENT_PLACEHOLDERS: Readonly<Record<string, string>> = {
  ...HOME_COUNTER_FIGURE_PLACEHOLDERS,
  '{{INSTALL_COMMAND}}': QUICKSTART_INSTALL_COMMAND,
  '{{PACKAGE_COUNT}}': String(PACKAGE_COUNT),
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
  for (const name of [...collectionNames, 'blog'] as const) {
    const directory = name === 'blog' ? name : 'docs/' + name;
    const prefix = '/' + directory + '/';
    collections[name] = [];
    for (const path of [...articles.keys()].sort()) {
      if (!path.startsWith(prefix)) continue;
      const stem = path.slice(prefix.length);
      if (!stem || stem.includes('/')) throw Error('Invalid article path: ' + path);
      collections[name].push(projectArticle(name, articles.get(path)!, stem));
      articles.delete(path);
    }
    if (!collections[name].length) throw Error('Empty collection: ' + directory);
  }
  if (articles.size) throw Error('Unmapped Oros articles: ' + [...articles.keys()].join(', '));
  return collections;
}
