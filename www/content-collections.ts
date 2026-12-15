import type { Article } from '@openelement/oros/generator';
import { ARTICLE_COLLECTION_ROUTES } from './lib/article-collection-routes.ts';
import type { ArticleCollectionName } from './lib/article-collection-routes.ts';
import { SITE_DEFAULT_LOCALE } from './site-config.ts';

export const articleCollections = {
  guide: { ...ARTICLE_COLLECTION_ROUTES.guide, section: 'Guide' },
  architecture: { ...ARTICLE_COLLECTION_ROUTES.architecture, section: 'Principles' },
} satisfies Record<ArticleCollectionName, { basePath: string; root: string; section: string }>;

/** Unsuffixed documents belong to the configured default locale. */
export function articleIdentity(path: string) {
  const localized = path.match(/^(.*)\.([a-z]{2})$/);
  return { slug: localized?.[1] ?? path, locale: localized?.[2] ?? SITE_DEFAULT_LOCALE };
}

export function projectArticle(
  name: ArticleCollectionName | 'blog',
  article: Article,
  stem: string,
) {
  const { slug, locale } = articleIdentity(stem);
  const {
    title,
    order,
    section = name === 'blog' ? 'Blog' : articleCollections[name].section,
    lede,
    navLabel,
  } = article.metadata;
  if (
    typeof title !== 'string' ||
    typeof order !== 'number' ||
    !Number.isFinite(order) ||
    typeof section !== 'string' ||
    (lede !== undefined && typeof lede !== 'string') ||
    (navLabel !== undefined && typeof navLabel !== 'string') ||
    (article.metadata.locale !== undefined && article.metadata.locale !== locale) ||
    article.lang !== locale
  )
    throw Error(article.path + ': invalid article frontmatter');
  return {
    slug,
    locale,
    frontmatter: {
      title,
      order,
      locale,
      section,
      ...(lede === undefined ? {} : { lede }),
      ...(navLabel === undefined ? {} : { navLabel }),
    },
    html: article.html,
    outline: article.outline,
  };
}

export type CollectionEntry = ReturnType<typeof projectArticle>;
