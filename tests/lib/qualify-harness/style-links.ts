/**
 * Request-time style-link reader for the qualify harnesses (M09-2e / P-1b).
 *
 * The generated SSR entry seeds the element runtime's style-link carrier before
 * the render pass:
 *
 *   __setRequestTimeStyleSheetUrls(
 *     ["/client/assets/<shared-component-sheet>.css"],
 *     [["<tag>", ["/client/assets/<authored>.css", "/client/assets/<shared>.css"]], …],
 *   )
 *
 * This module reads that call as DATA (balanced-paren slice + JSON.parse of the
 * two array literals) and never imports, loads or runs the generated entry.
 * The first argument is the app-wide shared component stylesheet list; the
 * second is the per-tag ordered marked-link list each DSD template must
 * declare.
 */

export interface RequestTimeStyleLinks {
  /** The app-wide shared COMPONENT stylesheet URLs (the call's first argument). */
  readonly componentSheets: readonly string[];
  /** tag -> the ordered stylesheet URL list its DSD template must declare. */
  readonly byTag: ReadonlyMap<string, readonly string[]>;
}

/** The setter's call-site marker (the bundled module also DECLARES the function). */
const CALL_PATTERN = /__setRequestTimeStyleSheetUrls\s*\(/g;

/**
 * Split `text` on top-level commas (bracket/brace/paren and string aware), so
 * each argument stays a single JSON array literal.
 */
function splitTopLevelArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      continue;
    }
    if (character === '[' || character === '{' || character === '(') depth += 1;
    else if (character === ']' || character === '}' || character === ')') depth -= 1;
    else if (character === ',' && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part.length > 0);
}

function parseStringArray(text: string, label: string): string[] {
  const value = JSON.parse(text) as unknown;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${label} in __setRequestTimeStyleSheetUrls must be an array of strings`);
  }
  return value as string[];
}

/**
 * Parse the `__setRequestTimeStyleSheetUrls(componentSheets, islandEntries)` call
 * out of the generated server entry text. Fails closed (throws) on a missing or
 * malformed call: the style delivery is a build fact, never a default.
 */
export function extractRequestTimeStyleLinks(entryJs: string): RequestTimeStyleLinks {
  // The bundled server entry also carries the setter's own DECLARATION
  // (`function __setRequestTimeStyleSheetUrls(urls, islandEntries) { … }`), so
  // the call is the occurrence that is not a function declaration AND passes
  // an array literal as its first argument. The names its declaration uses are
  // not JSON and would otherwise be parsed as data.
  let open = -1;
  // The pattern is module-scoped and stateful (`g`): always scan from the start.
  CALL_PATTERN.lastIndex = 0;
  for (let match = CALL_PATTERN.exec(entryJs); match !== null; match = CALL_PATTERN.exec(entryJs)) {
    const before = entryJs.slice(Math.max(0, match.index - 24), match.index);
    if (/\bfunction\s+$/.test(before)) continue;
    const afterParen = match.index + match[0].length;
    if (/^\s*\[/.test(entryJs.slice(afterParen, afterParen + 16))) {
      open = afterParen;
      break;
    }
  }
  if (open < 0) {
    throw new Error('__setRequestTimeStyleSheetUrls call not found in the generated server entry');
  }
  let depth = 1;
  let quote: '"' | "'" | '`' | null = null;
  let escaped = false;
  let close = -1;
  for (let index = open; index < entryJs.length; index += 1) {
    const character = entryJs[index];
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character;
      continue;
    }
    if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
  }
  if (close < 0) {
    throw new Error(
      '__setRequestTimeStyleSheetUrls call is unbalanced in the generated server entry',
    );
  }
  const args = splitTopLevelArguments(entryJs.slice(open, close));
  if (args.length !== 2) {
    throw new Error(
      `__setRequestTimeStyleSheetUrls must receive (componentSheets, islandEntries); ` +
        `the generated server entry passes ${args.length} argument(s)`,
    );
  }
  const componentSheets = parseStringArray(args[0]!, 'componentSheets');
  const rawEntries = JSON.parse(args[1]!) as unknown;
  if (!Array.isArray(rawEntries)) {
    throw new Error('islandEntries in __setRequestTimeStyleSheetUrls must be an array');
  }
  const byTag = new Map<string, readonly string[]>();
  for (const [index, rawEntry] of rawEntries.entries()) {
    if (
      !Array.isArray(rawEntry) ||
      rawEntry.length !== 2 ||
      typeof rawEntry[0] !== 'string' ||
      !Array.isArray(rawEntry[1])
    ) {
      throw new Error(
        `islandEntries[${index}] in __setRequestTimeStyleSheetUrls must be a [tag, urls] pair`,
      );
    }
    const tag = rawEntry[0] as string;
    const urls = rawEntry[1] as unknown[];
    if (urls.some((url) => typeof url !== 'string')) {
      throw new Error(
        `islandEntries[${index}] (${tag}) in __setRequestTimeStyleSheetUrls must list string URLs`,
      );
    }
    if (byTag.has(tag)) {
      throw new Error(`islandEntries declares the tag ${JSON.stringify(tag)} more than once`);
    }
    byTag.set(tag, urls as string[]);
  }
  return { componentSheets, byTag };
}
