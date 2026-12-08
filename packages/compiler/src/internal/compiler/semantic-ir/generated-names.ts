/**
 * The generated-name conflict rules: ONE implementation for every compiler
 * stage that refuses an authored identifier colliding with a compiler-owned
 * one, and the ONE owner of the emitted-token facts a downstream stage
 * compares against (S4-02).
 *
 * The rule used to exist in five shapes: the generated-element tail's inline
 * token scan, that stage's two text probes (`identifierOccurs` /
 * `exportsSsrFunction`), the root-setup and leaf-setup fixed-name checks, and
 * the body-globals check in the leaf generator — plus a post-emit
 * `replaceAll` that subtracted the compiler-owned source the tail had injected
 * into the leaf, just so the token scan would not flag its own reference.
 *
 * Every one of those is now one of the two primitives below. The leaf
 * generator reports its written phase functions and its own identifier tokens
 * as return-only facts (`GeneratedLeafModule.phases` /
 * `GeneratedLeafModule.ownIdentifierTokens`), so no consumer re-derives a
 * generation fact by scanning generated text.
 *
 * Compiler-private: this module is under `semantic-ir/`, which the published
 * compiler surface excludes.
 */

/**
 * The first compiler-owned name that a name set (authored bindings, props
 * parameters, member names, …) already uses, or `undefined` when the sets are
 * disjoint. Callers own the diagnostic code, the message and the source span;
 * this is the ONE exact-spelling collision rule they share.
 */
export function authoredNameCollision(
  owned: readonly string[],
  authored: Iterable<string>,
): string | undefined {
  const authoredSet = new Set(authored);
  return owned.find((name) => authoredSet.has(name));
}

/**
 * The identifier lexemes of emitted text: every maximal `[A-Za-z0-9_$]` run,
 * as a set. Conservative on purpose — an occurrence inside a string literal or
 * a comment still counts, because JavaScript module scope is the only question
 * and text conservatism is the safe direction. `ProfileElement` therefore does
 * not hide inside `ProfileElementExtra`, while a same-token occurrence in a
 * string is still a fail-closed collision.
 */
export function emittedIdentifierTokens(text: string): ReadonlySet<string> {
  return new Set(text.match(/[A-Za-z0-9_$]+/g) ?? []);
}

/** The compiler-owned names that occur as identifier lexemes in `tokens`. */
export function collidingGeneratedNames(
  tokens: ReadonlySet<string>,
  owned: readonly string[],
): readonly string[] {
  return owned.filter((name) => tokens.has(name));
}
