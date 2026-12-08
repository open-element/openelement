/**
 * Built-HTML tag and attribute extraction — the ONE parser for reading the
 * emitted documents (audit S5-03).
 *
 * The release/dist checkers and the Site post-processing tools inspect
 * generated HTML (link/script/media tags, their attributes, embedded script
 * bodies). Before this module each consumer carried its own regex with its
 * own quoting grammar — double-quoted only in some readers, double/single/
 * unquoted in others, exact-attribute-order assumptions in a third — so a
 * serializer spelling change could pass one gate and silently fail another.
 *
 * Contract:
 * - a start tag is `<` + an ASCII letter + a tag name; closing tags, comments,
 *   doctypes and processing instructions are never start tags;
 * - a start tag ends at the first `>` that is not inside a quoted attribute
 *   value, and `/>` is recognized as the self-closing form;
 * - attribute values are double-quoted, single-quoted or unquoted; attribute
 *   names are case-insensitive; a bare attribute is present with an empty
 *   value; whitespace around `=` is ignored; values may contain `>`;
 * - a script element's body is the text between its start tag and the first
 *   `</script` end-tag open (followed by whitespace, `/` or `>`), the grammar
 *   the HTML tokenizer uses for a non-escaped raw-text end tag;
 * - malformed input fails soft: an unterminated quoted value ends the scan at
 *   that tag (no partial attribute map is returned), and a missing end tag
 *   leaves the element out of the script list.
 *
 * The parser is deliberately not a general HTML DOM: it reads exactly the
 * machine-emitted document shapes the dist gates assert, and its positive/
 * negative boundary matrix is pinned in `built-html.test.ts`.
 */

/** One start tag found in an HTML document. */
export interface HtmlTag {
  /** Lowercase tag name (e.g. `link`). */
  readonly name: string;
  /** Lowercase attribute name -> first value (`''` for a bare attribute). */
  readonly attributes: ReadonlyMap<string, string>;
  /** The tag's source text, from `<` through the closing `>`. */
  readonly raw: string;
  /** Offset of the `<` in the input. */
  readonly start: number;
  /** Offset just past the closing `>`. */
  readonly end: number;
}

/** One script element: its attributes plus the raw body text. */
export interface HtmlScriptElement extends HtmlTag {
  /** Raw text between the start tag and the `</script` end-tag open. */
  readonly content: string;
}

const TAG_START = /<([a-zA-Z][^\s/>]*)/gu;
/** `</script` followed by the HTML tokenizer's raw-text end conditions. */
const SCRIPT_END = /<\/script(?=[\t\n\f\r />])/giu;
const COMMENT_OPEN = /<!--/gu;
/** One `<!--` … `-->` span; an unterminated comment runs to the document end. */
interface CommentSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * The document's comment spans. HTML comments are markup-ignored: a
 * `<script>`/`<link>` spelled inside one is text the browser never treats as
 * a tag, so the parser must not either. An unterminated comment swallows the
 * rest of the document, exactly as the HTML tokenizer does.
 */
function commentSpans(html: string): CommentSpan[] {
  const spans: CommentSpan[] = [];
  COMMENT_OPEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMENT_OPEN.exec(html)) !== null) {
    const close = html.indexOf('-->', match.index + 4);
    const end = close === -1 ? html.length : close + 3;
    spans.push({ start: match.index, end });
    COMMENT_OPEN.lastIndex = end;
  }
  return spans;
}

/** The end of the comment span containing `index`, or null when it is markup. */
function commentEndAt(spans: readonly CommentSpan[], index: number): number | null {
  for (const span of spans) {
    if (index > span.start && index < span.end) return span.end;
    if (span.start > index) break;
  }
  return null;
}

/** Read one attribute name/value pair starting at `index`; null when the tag ends. */
function readAttribute(
  html: string,
  index: number,
): { name: string; value: string; next: number } | { end: number } | null {
  const length = html.length;
  let cursor = index;
  while (cursor < length && /\s/u.test(html[cursor]!)) cursor++;
  if (cursor >= length) return null;
  if (html[cursor] === '>') return { end: cursor + 1 };
  if (html[cursor] === '/' && html[cursor + 1] === '>') return { end: cursor + 2 };
  const nameStart = cursor;
  while (cursor < length && !/[\s=/>]/u.test(html[cursor]!)) cursor++;
  if (cursor === nameStart) {
    // A stray `/` (not `/>`) — skip it instead of misreading the next token.
    return { name: '', value: '', next: cursor + 1 };
  }
  const name = html.slice(nameStart, cursor).toLowerCase();
  while (cursor < length && /\s/u.test(html[cursor]!)) cursor++;
  let value = '';
  if (html[cursor] === '=') {
    cursor++;
    while (cursor < length && /\s/u.test(html[cursor]!)) cursor++;
    const quote = html[cursor];
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, cursor + 1);
      if (close === -1) return null; // unterminated quoted value: fail soft
      value = html.slice(cursor + 1, close);
      cursor = close + 1;
    } else {
      const valueStart = cursor;
      while (cursor < length && !/[\s>]/u.test(html[cursor]!)) cursor++;
      value = html.slice(valueStart, cursor);
    }
  }
  return { name, value, next: cursor };
}

/** Parse the start tag beginning at `start` (which holds `<name`). */
function parseStartTag(
  html: string,
  start: number,
  nameEnd: number,
): { tag: HtmlTag; tagName: string } | null {
  const name = html.slice(start + 1, nameEnd).toLowerCase();
  const attributes = new Map<string, string>();
  let cursor = nameEnd;
  for (;;) {
    const step = readAttribute(html, cursor);
    if (step === null) return null;
    if ('end' in step) {
      return {
        tagName: name,
        tag: {
          name,
          attributes,
          raw: html.slice(start, step.end),
          start,
          end: step.end,
        },
      };
    }
    if (step.name !== '' && !attributes.has(step.name)) attributes.set(step.name, step.value);
    cursor = step.next;
  }
}

/** Every start tag in the document, in source order. */
export function findTags(html: string): HtmlTag[] {
  const tags: HtmlTag[] = [];
  const comments = commentSpans(html);
  TAG_START.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_START.exec(html)) !== null) {
    const skipTo = commentEndAt(comments, match.index);
    if (skipTo !== null) {
      TAG_START.lastIndex = skipTo;
      continue;
    }
    const parsed = parseStartTag(html, match.index, match.index + match[0].length);
    if (parsed === null) break;
    const next = parsed.tag.end;
    if (parsed.tagName === 'script') {
      // Consume the script body so a `<link>`-shaped string inside JavaScript
      // is never read as a document tag; the body is exposed by
      // findScriptElements instead.
      SCRIPT_END.lastIndex = next;
      const close = SCRIPT_END.exec(html);
      if (close === null) continue;
      tags.push(parsed.tag);
      TAG_START.lastIndex = close.index + 1;
      continue;
    }
    tags.push(parsed.tag);
    TAG_START.lastIndex = next;
  }
  return tags;
}

/** Every start tag with the given (lowercase) name, in source order. */
export function findTagsNamed(html: string, name: string): HtmlTag[] {
  const wanted = name.toLowerCase();
  return findTags(html).filter((tag) => tag.name === wanted);
}

/** The first script element's body text, or undefined when absent/unclosed. */
export function findScriptElements(html: string): HtmlScriptElement[] {
  const scripts: HtmlScriptElement[] = [];
  const comments = commentSpans(html);
  TAG_START.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_START.exec(html)) !== null) {
    const skipTo = commentEndAt(comments, match.index);
    if (skipTo !== null) {
      TAG_START.lastIndex = skipTo;
      continue;
    }
    const parsed = parseStartTag(html, match.index, match.index + match[0].length);
    if (parsed === null) break;
    if (parsed.tagName !== 'script') {
      TAG_START.lastIndex = parsed.tag.end;
      continue;
    }
    SCRIPT_END.lastIndex = parsed.tag.end;
    const close = SCRIPT_END.exec(html);
    if (close === null) break;
    scripts.push({
      ...parsed.tag,
      content: html.slice(parsed.tag.end, close.index),
    });
    TAG_START.lastIndex = close.index + 1;
  }
  return scripts;
}

/** The tag's attribute value, or undefined when the attribute is absent. */
export function attributeValue(tag: HtmlTag, name: string): string | undefined {
  return tag.attributes.get(name.toLowerCase());
}

/** True when the tag carries the attribute (bare attributes included). */
export function hasAttribute(tag: HtmlTag, name: string): boolean {
  return tag.attributes.has(name.toLowerCase());
}

/** One paired element: its start tag plus the raw text before its end tag. */
export interface HtmlElement extends HtmlTag {
  /** Raw text between the start tag and the `</name` end-tag open. */
  readonly content: string;
}

/**
 * Paired elements with the given (lowercase) name, in source order.
 *
 * An element whose end tag is absent is skipped: a truncated document must
 * not read as a shorter element. Nested same-name elements are not tracked —
 * built documents do not nest anchors and the readers that need script bodies
 * use {@linkcode findScriptElements}; this is the flat pairing the dist gates
 * assert over, not an HTML tree.
 */
export function findElements(html: string, name: string): HtmlElement[] {
  const wanted = name.toLowerCase();
  const endPattern = new RegExp(`</${wanted}(?=[\\t\\n\\f\\r />])`, 'giu');
  const elements: HtmlElement[] = [];
  const comments = commentSpans(html);
  TAG_START.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_START.exec(html)) !== null) {
    const skipTo = commentEndAt(comments, match.index);
    if (skipTo !== null) {
      TAG_START.lastIndex = skipTo;
      continue;
    }
    const parsed = parseStartTag(html, match.index, match.index + match[0].length);
    if (parsed === null) break;
    const next = parsed.tag.end;
    if (parsed.tagName !== wanted) {
      TAG_START.lastIndex = next;
      continue;
    }
    endPattern.lastIndex = next;
    const close = endPattern.exec(html);
    if (close === null) break;
    elements.push({ ...parsed.tag, content: html.slice(next, close.index) });
    TAG_START.lastIndex = close.index + 1;
  }
  return elements;
}
