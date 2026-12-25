/**
 * Cross-environment CSSStyleSheet abstraction.
 *
 * In browsers this delegates to the native CSSStyleSheet API. In SSR runtimes
 * it falls back to a minimal in-memory implementation that exposes the subset
 * used by OpenElement and renderToString().
 */

import type { StyleSheetLike, StyleSheetRule } from '@openelement/protocol/style-sheet';
export type { StyleSheetLike, StyleSheetRule };

function isAsciiWhitespace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13);
}

function parseRules(css: string): StyleSheetRule[] {
  const rules: StyleSheetRule[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len && isAsciiWhitespace(css.charCodeAt(i))) i++;
    if (i >= len) break;

    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }

    const boundary = nextStructuralBraceOrSemicolon(css, i);
    if (boundary === -1) {
      const trailing = css.substring(i).trim();
      if (trailing) rules.push({ cssText: trailing });
      break;
    }

    // Statement rule without braces (e.g. `@charset`, `@import`, `@layer base;`).
    if (css[boundary] === ';') {
      const ruleText = css.substring(i, boundary + 1).trim();
      if (ruleText) rules.push({ cssText: ruleText });
      i = boundary + 1;
      continue;
    }

    let depth = 0;
    let j = boundary;
    while (j < len) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') {
        depth--;
        if (depth === 0) break;
      }
      j = skipProtected(css, j);
    }
    if (depth !== 0) break;

    const ruleText = css.substring(i, j + 1).trim();
    if (ruleText) rules.push({ cssText: ruleText });
    i = j + 1;
  }

  if (rules.length === 0 && css.trim()) {
    rules.push({ cssText: css.trim() });
  }
  return rules;
}

/**
 * The next position at or after `from` holding `{` or `;` at a STRUCTURAL
 * position — outside CSS strings (single/double quoted), backslash escapes,
 * and comments. Rules are found by brace counting, and a `}` inside
 * `content: "}"`, an escaped selector `.\{` (Tailwind v4 arbitrary values),
 * a quoted string, or a comment is content, never a rule boundary (alpha15 N-2A).
 */
function nextStructuralBraceOrSemicolon(css: string, from: number): number {
  let i = from;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '{' || ch === ';') return i;
    i = skipProtected(css, i);
  }
  return -1;
}

/**
 * The first index at or after `from` not inside a string, backslash escape, or
 * comment: skips a quoted string to its closing quote (honouring backslash
 * escapes), a CSS backslash escape pair, and a comment to its terminator;
 * every other character advances by one.
 */
function skipProtected(css: string, from: number): number {
  const char = css[from];
  if (char === '\\') {
    return Math.min(from + 2, css.length);
  }
  if (char === '/' && css[from + 1] === '*') {
    const end = css.indexOf('*/', from + 2);
    return end === -1 ? css.length : end + 2;
  }
  if (char === '"' || char === "'") {
    let i = from + 1;
    while (i < css.length) {
      if (css[i] === '\\') {
        i += 2;
        continue;
      }
      if (css[i] === char) return i + 1;
      i++;
    }
    return css.length;
  }
  return from + 1;
}

class ShimStyleSheet implements StyleSheetLike {
  #rules: StyleSheetRule[] = [];
  #cssText = '';

  get cssRules(): StyleSheetRule[] {
    return this.#rules;
  }

  /** Preserved for third-party SSR renderers (such as @lit-labs/ssr) that read `style.cssText`. */
  get cssText(): string {
    return this.#cssText;
  }

  replaceSync(text: string): void {
    this.#cssText = text;
    this.#rules = parseRules(text);
  }
}

/** Cross-realm StyleSheet constructor: the native CSSStyleSheet or the internal shim. */
export const StyleSheet: new () => StyleSheetLike =
  typeof globalThis.CSSStyleSheet === 'function'
    ? (globalThis.CSSStyleSheet as unknown as new () => StyleSheetLike)
    : ShimStyleSheet;
