/**
 * Linear boundary trims for hot paths that previously used quantified regexes.
 *
 * `replace(/^-+|-+$/gu, '')` and `replace(/\s*$/u, '')` backtrack
 * quadratically on long runs that are not at the boundary, which is a ReDoS
 * shape for untrusted or generated input. Both helpers scan once.
 */

/** Strip every leading and trailing occurrence of one character in one pass. */
export function trimCharacterEdges(value: string, character: string): string {
  if (character.length !== 1) {
    throw new TypeError(
      `trimCharacterEdges expects one character, received ${JSON.stringify(character)}`,
    );
  }
  const code = character.charCodeAt(0);
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === code) start += 1;
  while (end > start && value.charCodeAt(end - 1) === code) end -= 1;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

/**
 * Strip trailing ECMAScript Whitespace and LineTerminator characters in one
 * pass. `trimEnd` has exactly the character set of the regex `\s`, without
 * backtracking.
 */
export function trimTrailingWhitespace(value: string): string {
  return value.trimEnd();
}
