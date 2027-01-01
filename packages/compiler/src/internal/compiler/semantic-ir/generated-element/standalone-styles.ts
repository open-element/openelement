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

import {
  isStyleSideEffectSpecifier,
  splitStyleSpecifier,
} from '../../semantic-core/style-specifier.ts';

export { isStyleSideEffectSpecifier };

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
  const { base, query, hash } = splitStyleSpecifier(specifier);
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
