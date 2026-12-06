/**
 * Quote data embedded in generated JavaScript. Escape script delimiters and
 * line separators as well as JSON string metacharacters so the same literal
 * is safe in a module and an inline script. The router has the same policy
 * but depends on the compiler, so the compiler cannot import its helper.
 */
const UNSAFE_JS_LITERAL_CHARS_RE = /[<>\u2028\u2029]/g;
const UNSAFE_JS_LITERAL_CHAR_ESCAPES: Record<string, string> = {
  '<': '\\u003C',
  '>': '\\u003E',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/** Serialize any JSON-serializable value for safe embedding in generated JS. */
export function quoteGeneratedJavaScriptValue(value: unknown, space?: string | number): string {
  return JSON.stringify(value, null, space).replace(
    UNSAFE_JS_LITERAL_CHARS_RE,
    (char) => UNSAFE_JS_LITERAL_CHAR_ESCAPES[char],
  );
}
