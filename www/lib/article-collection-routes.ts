/** The guide overview is the Docs hub. Other collection roots serve their own overview. */
export const ARTICLE_COLLECTION_ROUTES = {
  guide: { basePath: '/guide', root: '/docs', section: 'Guide' },
  architecture: { basePath: '/architecture', root: '/architecture', section: 'Principles' },
} as const;

/** The article collections the site generates routes and content for. */
export type ArticleCollectionName = keyof typeof ARTICLE_COLLECTION_ROUTES;
export const collectionNames = Object.keys(ARTICLE_COLLECTION_ROUTES) as ArticleCollectionName[];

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
  for (const collection of collectionNames) {
    const { basePath, root } = ARTICLE_COLLECTION_ROUTES[collection];
    if (root === basePath && route === root) return { collection, slug: collection };
    const prefix = `${basePath}/`;
    if (!route.startsWith(prefix)) continue;
    const slug = route.slice(prefix.length);
    if (ARTICLE_SLUG.test(slug)) return { collection, slug };
  }
  return null;
}
