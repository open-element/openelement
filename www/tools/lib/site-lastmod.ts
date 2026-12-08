/**
 * Per-route source dates for sitemap <lastmod>.
 *
 * The canonical source is `www/lib/content-dates.json`, the committed
 * hand-maintained manifest that `check-content-dates.ts` validates against
 * the docs tree. The route -> article mapping is the shared reverse of
 * `www/lib/article-collection-routes.ts` (`articleBehindRoute`, the same map
 * the pages project and the redirect tooling reads): the collection overview
 * article lives at the collection root and every other article at
 * `<basePath>/<slug>`, with locale-prefixed routes taking that locale's stamp.
 * Routes without a known source date are absent from the map so the renderer
 * omits <lastmod> instead of guessing.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES, type SiteLocale } from '../../site-config.ts';
import { articleBehindRoute } from '../../lib/article-collection-routes.ts';
import { readFile } from 'node:fs/promises';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

interface ContentDatesManifest {
  // Locale keys are the built locale set, never a restated en/zh pair: the
  // manifest validator (check-content-dates.ts) requires one stamp per
  // SITE_LOCALES entry.
  articles: Record<string, Partial<Record<SiteLocale, string>>>;
}

/** The article source behind a locale-stripped route, or null. */
function articleFor(route: string): string | null {
  const match = articleBehindRoute(route);
  return match === null ? null : `${match.collection}/${match.slug}`;
}

export async function articleLastmodByRoute(
  routes: readonly string[],
  manifestFile = join(repoRoot, 'www/lib/content-dates.json'),
): Promise<Map<string, string>> {
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as ContentDatesManifest;
  const out = new Map<string, string>();
  for (const route of routes) {
    let path = route;
    let locale = SITE_DEFAULT_LOCALE;
    for (const candidate of SITE_LOCALES) {
      if (candidate === SITE_DEFAULT_LOCALE) continue;
      if (path === `/${candidate}`) {
        path = '/';
        locale = candidate;
        break;
      }
      if (path.startsWith(`/${candidate}/`)) {
        path = path.slice(candidate.length + 1);
        locale = candidate;
        break;
      }
    }
    const article = articleFor(path);
    if (!article) continue;
    const stamp = manifest.articles[article]?.[locale];
    if (stamp && stamp !== 'uncommitted') out.set(route, stamp);
  }
  return out;
}
