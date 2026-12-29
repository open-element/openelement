/**
 * Standalone `defineElement` side-effect CSS specifiers.
 *
 * The authored module writes `import './counter.css'`. A standalone element
 * owns no document-level CSS asset resolver: its generated module imports the
 * same stylesheet with Vite's `?inline` query, wraps the returned text in a
 * `StyleSheet` and hands it to the shell's `styles` adoption (light document,
 * open shadow root or closed shadow root). These helpers keep the classifier
 * and the query rewrite in one place so normalization and emission cannot
 * disagree about what counts as a style import or how its query is spelled.
 */

/** The stylesheet extensions Vite's CSS pipeline owns (`css` first). */
const STYLE_EXTENSION = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)$/i;

/** Explicit non-style asset queries keep their authored meaning. */
const NON_STYLE_QUERY = /(?:^|[?&])(?:raw|url|worker|sharedworker)(?:[=&]|$)/i;

interface SplitSpecifier {
  readonly base: string;
  readonly query: string;
  readonly hash: string;
}

function splitSpecifier(specifier: string): SplitSpecifier {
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
  const { base, query } = splitSpecifier(specifier);
  if (NON_STYLE_QUERY.test(query)) return false;
  return STYLE_EXTENSION.test(base);
}

/**
 * Rewrite an authored stylesheet specifier to Vite's inlining form while
 * preserving its existing query parameters and fragment.
 *
 * - `./counter.css` -> `./counter.css?inline`
 * - `./counter.css?theme=dark` -> `./counter.css?theme=dark&inline`
 * - `./counter.css#frag` -> `./counter.css?inline#frag`
 * - `./counter.css?inline#frag` -> unchanged
 */
export function inlineStyleSpecifier(specifier: string): string {
  const { base, query, hash } = splitSpecifier(specifier);
  const params = query === '' ? [] : query.split('&').filter((part) => part !== '');
  const alreadyInline = params.some((part) => part === 'inline' || part.startsWith('inline='));
  if (!alreadyInline) params.push('inline');
  return `${base}?${params.join('&')}${hash}`;
}

/**
 * Keep one authored specifier per inline module identity. Vite allocates one
 * module record per resolved `?inline` specifier, so two authored spellings
 * that normalize to the same inline specifier (`./a.css` and `./a.css?inline`,
 * or a repeated import) must share one StyleSheet instead of allocating two.
 */
export function dedupeInlineStyleSpecifiers(specifiers: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const specifier of specifiers) {
    const key = inlineStyleSpecifier(specifier);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(specifier);
  }
  return unique;
}
