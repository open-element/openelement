/**
 * The one stylesheet-specifier grammar shared by semantic-core liveness, the
 * `defineElement` side-effect collector and the generated-element inline
 * rewrite. Keeping the extension and query rules here lets those readers agree
 * on what counts as a CSS side-effect import.
 */

/** The stylesheet extensions Vite's CSS pipeline owns (`css` first). */
const STYLE_EXTENSION = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)$/i;

/** Explicit non-style asset queries keep their authored meaning. */
const NON_STYLE_QUERY = /(?:^|[?&])(?:raw|url|worker|sharedworker)(?:[=&]|$)/i;

/** The base/query/hash split of one authored module specifier. */
export interface StyleSpecifierParts {
  readonly base: string;
  readonly query: string;
  readonly hash: string;
}

export function splitStyleSpecifier(specifier: string): StyleSpecifierParts {
  const hashIndex = specifier.indexOf('#');
  const beforeHash = hashIndex === -1 ? specifier : specifier.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : specifier.slice(hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  return {
    base: queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex),
    query: queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1),
    hash,
  };
}

/**
 * True when a binding-less import of this specifier is a CSS side-effect
 * import. Queries that explicitly ask for raw text or an asset URL are not
 * stylesheet injections and stay preserved as authored side effects.
 */
export function isStyleSideEffectSpecifier(specifier: string): boolean {
  const { base, query } = splitStyleSpecifier(specifier);
  if (NON_STYLE_QUERY.test(query)) return false;
  return STYLE_EXTENSION.test(base);
}
