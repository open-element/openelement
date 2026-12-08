import { ARTICLE_COLLECTION_ROUTES } from './lib/article-collection-routes.ts';
import type { ArticleCollectionName } from './lib/article-collection-routes.ts';
import type { CollectionOptions, CollectionSchema } from './lib/content.ts';
import { renderSiteMarkdown } from './lib/markdown.ts';
import { SITE_DEFAULT_LOCALE } from './site-config.ts';

/**
 * Article frontmatter owns article titles and short `navLabel` copy. The
 * global documentation sidebar's four groups and their membership/order are
 * curated in www/tools/generate-site-nav.ts so the same information
 * architecture appears on every route; frontmatter `section` remains useful
 * to other collection consumers but does not filter or regroup that tree.
 *
 * Every article collection renders through the shared build-time markdown
 * pipeline (www/lib/markdown.ts): fences compile to Shiki token spans at
 * generation time, so the emitted data modules carry fully highlighted HTML.
 *
 * The content-locale convention is one suffix rule: the default locale's file
 * is unsuffixed (`api.md`) and every other built locale carries its tag
 * (`api.zh.md`, resolved by the schema transform). The default comes from
 * www/site-config.ts, never a locale literal here, and the collection roster
 * is typed from www/lib/article-collection-routes.ts so a new collection
 * cannot be added to the URL map without its content config.
 */
function articleSchema(defaultSection: string): CollectionSchema {
  return {
    fields: {
      title: { type: 'string', required: true },
      lede: 'string',
      order: { type: 'number', required: true },
      locale: { type: 'string', default: SITE_DEFAULT_LOCALE },
      section: { type: 'string', default: defaultSection },
      navLabel: 'string',
    },
    transform(frontmatter, context) {
      const localized = context.slug.match(/^(.*)\.([a-z]{2})$/);
      return {
        slug: localized?.[1] ?? context.slug,
        frontmatter: { ...frontmatter, locale: localized?.[2] ?? SITE_DEFAULT_LOCALE },
      };
    },
  };
}

export const articleCollections = {
  guide: {
    contentDir: 'content/docs/guide',
    basePath: ARTICLE_COLLECTION_ROUTES.guide.basePath,
    schema: articleSchema('Guide'),
    markdown: renderSiteMarkdown,
  },
  architecture: {
    contentDir: 'content/docs/architecture',
    basePath: ARTICLE_COLLECTION_ROUTES.architecture.basePath,
    schema: articleSchema('Principles'),
    markdown: renderSiteMarkdown,
  },
} satisfies Record<ArticleCollectionName, CollectionOptions>;
