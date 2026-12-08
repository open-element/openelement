/**
 * The ONE declaration of each article collection's URL mapping (audit
 * AUDIT-04).
 *
 * Every consumer reads the same URL facts from this dependency-free module:
 *
 * - the build tooling — `www/content-collections.ts` `basePath` (consumed by
 *   the nav, sitemap and article-route generators), plus the Node-only tool
 *   readers `www/tools/lib/site-lastmod.ts` (sitemap `<lastmod>`) and
 *   `www/tools/lib/site-retired.ts` (redirect fragment verification and
 *   baseline retired-title collection), which resolve a route back to the
 *   article behind it through `articleBehindRoute`;
 * - the runtime article projection — `www/app/site-ui/article-page-model.ts`
 *   `articleRoutePath`, consumed by page heads, canonicals and the pager.
 *
 * They cannot share a module with the collection loader — `www/lib/content.ts`
 * and `www/content-collections.ts` pull Node-only dependencies (filesystem,
 * gray-matter, Shiki) that a page bundle must never contain — so the URL map
 * lives here, dependency-free.
 *
 * `basePath` is the prefix of every article URL in the collection and must
 * equal the generated route directory name under `www/app/routes/`. `root` is
 * the route of the collection overview article when that article's slug is
 * the collection name; the guide's overview is served by the Docs hub
 * (`www/app/routes/docs/index.tsx`), not by `/guide`, which is why its root
 * differs from its basePath. The guard
 * (`www/__tests__/site-config-seams.test.ts`) fails when a consumer restates
 * a value or the route directory drifts from it.
 */
export const ARTICLE_COLLECTION_ROUTES = {
  guide: { basePath: '/guide', root: '/docs' },
  architecture: { basePath: '/architecture', root: '/architecture' },
} as const;

/** The article collections the site generates routes and content for. */
export type ArticleCollectionName = keyof typeof ARTICLE_COLLECTION_ROUTES;

/** The collection and content slug behind a locale-stripped site route. */
export interface ArticleRouteMatch {
  readonly collection: ArticleCollectionName;
  readonly slug: string;
}

/** One article slug segment: the generated route file pattern. */
const ARTICLE_SLUG = /^[a-z0-9-]+$/;

/**
 * The article behind a locale-stripped route, or `null` when the route is not
 * an article page.
 *
 * This is the ONE reverse of the URL mapping: a collection overview article
 * lives at the collection `root` when that root IS the basePath (the
 * architecture overview at `/architecture`); every other article lives at
 * `<basePath>/<slug>`. The guide's root is the Docs hub (`/docs`), served by
 * `www/app/routes/docs/index.tsx` rather than by the collection, so it maps to
 * no article. A route outside the declared collections, or a non-slug segment
 * (`/guide/foo/bar`), returns `null` — callers omit the datum instead of
 * guessing.
 */
export function articleBehindRoute(route: string): ArticleRouteMatch | null {
  for (const collection of Object.keys(ARTICLE_COLLECTION_ROUTES) as ArticleCollectionName[]) {
    const { basePath, root } = ARTICLE_COLLECTION_ROUTES[collection];
    if (root === basePath && route === root) return { collection, slug: collection };
    const prefix = `${basePath}/`;
    if (!route.startsWith(prefix)) continue;
    const slug = route.slice(prefix.length);
    if (ARTICLE_SLUG.test(slug)) return { collection, slug };
  }
  return null;
}
