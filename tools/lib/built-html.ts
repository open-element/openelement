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
 * - script, style, textarea and title bodies do not introduce nested tags.
 *   A script element's body is the text between its start tag and the first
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
  /** Present on a script with non-whitespace text, even when it has a src. */
  readonly hasScriptBody?: true;
}

/** One paired element: its start tag plus the raw text before its end tag. */
interface HtmlElement extends HtmlTag {
  readonly content: string;
}

type HtmlScriptElement = HtmlElement;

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
function parseStartTag(html: string, start: number, nameEnd: number): HtmlTag | null {
  const name = html.slice(start + 1, nameEnd).toLowerCase();
  const attributes = new Map<string, string>();
  let cursor = nameEnd;
  for (;;) {
    const step = readAttribute(html, cursor);
    if (step === null) return null;
    if ('end' in step) {
      return { name, attributes, raw: html.slice(start, step.end), start, end: step.end };
    }
    if (step.name !== '' && !attributes.has(step.name)) attributes.set(step.name, step.value);
    cursor = step.next;
  }
}

// Only recognize comment openers in markup. A quoted attribute, script
// string or raw-text body may contain the same bytes without starting one.
function scan(
  html: string,
  open: (tag: HtmlTag) => void,
  close?: (name: string, offset: number) => void,
): void {
  const markup = close ? /<!--|<\/?[a-zA-Z][^\s/>]*/gu : /<!--|<[a-zA-Z][^\s/>]*/gu;
  const rawEnd = /<\/(script|style|textarea|title)(?=[\t\n\f\r />])/giu;
  let match: RegExpExecArray | null;
  while ((match = markup.exec(html)) !== null) {
    if (match[0] === '<!--') {
      const end = html.indexOf('-->', markup.lastIndex);
      if (end === -1) return;
      markup.lastIndex = end + 3;
      continue;
    }
    if (match[0][1] === '/') {
      close?.(match[0].slice(2).toLowerCase(), match.index);
      continue;
    }
    const tag = parseStartTag(html, match.index, markup.lastIndex);
    if (tag === null) return;
    markup.lastIndex = tag.end;
    if (
      tag.name === 'script' ||
      tag.name === 'style' ||
      tag.name === 'textarea' ||
      tag.name === 'title'
    ) {
      rawEnd.lastIndex = tag.end;
      let end: RegExpExecArray | null;
      do {
        end = rawEnd.exec(html);
        if (end === null) return;
      } while (end[1]!.toLowerCase() !== tag.name);
      if (tag.name === 'script' && end.index > tag.end && html.slice(tag.end, end.index).trim()) {
        open({ ...tag, hasScriptBody: true });
      } else {
        open(tag);
      }
      close?.(tag.name, end.index);
      markup.lastIndex = rawEnd.lastIndex;
    } else {
      open(tag);
    }
  }
}

/** Read serialized command text from generated code blocks, never as HTML. */
export function highlightedCodeText(content: string): string {
  let cursor = 0;
  let text = '';
  function token(name: string, start: number, end: number) {
    if ((name !== 'code' && name !== 'span') || end <= start)
      throw Error('Unexpected markup in highlighted code');
    text += content.slice(cursor, start);
    cursor = end;
  }
  scan(
    content,
    (tag) => token(tag.name, tag.start, tag.end),
    (name, start) => token(name, start, content.indexOf('>', start) + 1),
  );
  return text + content.slice(cursor);
}

/** Every start tag in the document, in source order. */
export function findTags(html: string): HtmlTag[] {
  const tags: HtmlTag[] = [];
  scan(html, (tag) => tags.push(tag));
  return tags;
}

/** Every start tag with the given name, in source order. */
export function findTagsNamed(html: string, name: string): HtmlTag[] {
  const wanted = name.toLowerCase();
  const tags: HtmlTag[] = [];
  scan(html, (tag) => {
    if (tag.name === wanted) tags.push(tag);
  });
  return tags;
}

/** Complete script elements with their unparsed body text. */
export function findScriptElements(html: string): HtmlScriptElement[] {
  return findElements(html, 'script');
}

/** The tag's attribute value, or undefined when the attribute is absent. */
export function attributeValue(tag: HtmlTag, name: string): string | undefined {
  return tag.attributes.get(name.toLowerCase());
}

/** True when the tag carries the attribute (bare attributes included). */
export function hasAttribute(tag: HtmlTag, name: string): boolean {
  return tag.attributes.has(name.toLowerCase());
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
  const elements: HtmlElement[] = [];
  let start: HtmlTag | undefined;
  scan(
    html,
    (tag) => {
      if (tag.name === wanted && !start) start = tag;
    },
    (closing, offset) => {
      if (closing !== wanted || !start) return;
      elements.push({ ...start, content: html.slice(start.end, offset) });
      start = undefined;
    },
  );
  return elements;
}

/** Report the first inline resource in a generated page, including inert script blocks. */
export function inlineResource(tags: readonly HtmlTag[]): string | undefined {
  for (const { name, attributes, hasScriptBody } of tags) {
    if (
      name === 'style' ||
      (name === 'script' && (hasScriptBody || !attributes.get('src')?.trim()))
    )
      return name;
    for (const [key, value] of attributes) {
      if (key === 'style' || /^on[a-z]+$/u.test(key)) return `${name}[${key}]`;
      if (key === 'srcset' && /(?:^|,)\s*(?:data|javascript):/iu.test(value))
        return `${name}[${key}]`;
      if (/^(?:src|href|xlink:href|poster)$/u.test(key) && /^\s*(?:data|javascript):/iu.test(value))
        return `${name}[${key}]`;
    }
  }
}
