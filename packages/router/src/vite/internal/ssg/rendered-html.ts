/**
 * Read opening tags from serialized HTML. The build's island manifest and
 * the document bootstrap both consume this walk, including the contents of
 * declarative shadow roots. It does not run a second render.
 *
 * The walk is a scan, not a tokenizer. Wherever it cannot prove which token
 * region the browser is in, it returns false so the bootstrap caller keeps
 * the client instead of shipping zero-JS over authored script: comment ends,
 * foreign content (SVG/MathML) raw-text spellings, CDATA sections, and
 * script-data escaped states.
 */

const RAW_TEXT_TAGS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);

/** SVG and MathML roots: inside them the raw-text spellings above are markup. */
const FOREIGN_CONTENT_ROOTS = new Set(['svg', 'math']);

function readTagName(html: string, start: number): { name: string; end: number } | undefined {
  let end = start;
  while (end < html.length && /[A-Za-z0-9:._-]/.test(html[end])) end++;
  if (end === start) return undefined;
  return { name: html.slice(start, end).toLowerCase(), end };
}

/**
 * Locate a raw-text element's close and report the content the scan would
 * skip. `undefined` means the close cannot be proven, so the caller fails
 * closed instead of guessing where the browser resumes.
 *
 * The end tag carries attributes like any other tag, so a quoted value can
 * hold `>` (`</style a=">">`). The close is therefore the attribute parse's
 * end, not the first `>` after the name.
 */
function readRawText(
  html: string,
  from: number,
  tagName: string,
): { contentStart: number; closeStart: number; end: number } | undefined {
  const close = new RegExp(`</${tagName}(?=[\\t\\n\\f\\r />])`, 'gi');
  close.lastIndex = from;
  const match = close.exec(html);
  if (!match) return undefined;
  const parsed = readAttributes(html, close.lastIndex);
  if (!parsed) return undefined;
  return { contentStart: from, closeStart: match.index, end: parsed.end };
}

export interface RenderedTag {
  name: string;
  attributes: ReadonlyMap<string, string>;
  inOpenShadow: boolean;
}

/**
 * The attributes of one tag (names ASCII-case-insensitive, a duplicate keeps
 * its first value) plus where its `>` ends it and whether that `>` carried the
 * self-closing flag. The flag is tokenizer state, not a suffix test: a `/`
 * before whitespace, or inside an unquoted value, does not self-close the tag.
 */
function readAttributes(
  html: string,
  from: number,
): { attributes: Map<string, string>; end: number; selfClosing: boolean } | undefined {
  const token =
    /[\t\n\f\r /]*([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/y;
  const attributes = new Map<string, string>();
  let index = from;
  while (index < html.length) {
    token.lastIndex = index;
    const match = token.exec(html);
    if (!match) {
      const closing = /^[\t\n\f\r /]*>/.exec(html.slice(index));
      if (!closing) return undefined;
      return {
        attributes,
        end: index + closing[0].length,
        // Only a `/` immediately before `>` enters the self-closing start tag
        // state: `<svg a="b"/>` and `<svg a/>` self-close, while `<svg / >`
        // and `<svg href=x/>` do not (Chromium keeps later markup foreign).
        selfClosing: closing[0].endsWith('/>'),
      };
    }
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    index = token.lastIndex;
  }
}

/**
 * Return the index just past the comment that opens at `start`, or undefined
 * when its end cannot be established from a plain scan.
 *
 * HTML ends a comment at `-->`, at the incorrectly closed `--!>`, and
 * abruptly when the opener is followed directly by `>` (`<!-->`) or `->`
 * (`<!--->`). Searching for `-->` alone skips those short forms and lets a
 * later `-->` hide the markup after them from the walk. A nested `<!--` runs
 * the tokenizer through states that can consume a dash the plain search
 * counts as a close, so that history is treated as unreadable: the caller
 * fails closed and the bootstrap caller keeps the client.
 */
function readCommentEnd(html: string, start: number): number | undefined {
  const content = start + 4;
  // Abrupt-closing-of-empty-comment forms.
  if (html[content] === '>') return content + 1;
  if (html.startsWith('->', content)) return content + 2;
  const close = /--!?>/g;
  close.lastIndex = content;
  const match = close.exec(html);
  if (!match) return undefined;
  const nested = html.indexOf('<!--', content);
  if (nested >= 0 && nested < match.index) return undefined;
  return match.index + match[0].length;
}

/**
 * Return false when authored markup cannot be read confidently. The
 * bootstrap caller can retain the client for that document; the manifest
 * caller keeps the definite tags it already observed.
 */
export function visitRenderedTags(
  html: string,
  visit: (tag: RenderedTag) => boolean | void,
): boolean {
  let index = 0;
  const templates: Array<'inert' | 'open' | 'closed'> = [];
  let inertTemplates = 0;
  const foreignRoots: string[] = [];
  let openRoots = 0;
  let closedRoots = 0;
  while (index < html.length) {
    const start = html.indexOf('<', index);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = readCommentEnd(html, start);
      if (end === undefined) return false;
      index = end;
      continue;
    }
    const next = html[start + 1];
    if (next === '!' || next === '?') {
      // A CDATA section is recognized only in foreign content, and only while
      // the adjusted current node is not an HTML element; after a breakout the
      // same bytes are a bogus comment ending at the first `>`. This scan does
      // not track that namespace history, so the region is unreadable either
      // way: fail closed. Every DOCTYPE and bogus-comment state ends at the
      // first `>`.
      if (html.startsWith('<![CDATA[', start)) return false;
      const end = html.indexOf('>', start + 2);
      if (end < 0) return false;
      index = end + 1;
      continue;
    }
    const closing = next === '/';
    const nameStart = start + (closing ? 2 : 1);
    const tag = readTagName(html, nameStart);
    if (!tag || !/[A-Za-z]/.test(html[nameStart])) {
      index = start + 1;
      continue;
    }
    const parsed = readAttributes(html, tag.end);
    if (!parsed) return false;
    const { name } = tag;
    const { attributes } = parsed;
    index = parsed.end;
    if (closing) {
      // Only the innermost open foreign root can end here; a mismatched end
      // tag (or one the browser ignores) leaves the stack unchanged, which
      // only makes the walk more conservative. An unclosed root fails closed
      // below.
      if (foreignRoots.at(-1) === name) foreignRoots.pop();
      if (name === 'template') {
        const mode = templates.pop();
        if (mode === 'inert') inertTemplates--;
        if (mode === 'open') openRoots--;
        if (mode === 'closed') closedRoots--;
      }
      continue;
    }
    if (
      inertTemplates === 0 &&
      visit({ name, attributes, inOpenShadow: openRoots > 0 && closedRoots === 0 }) === false
    ) {
      return true;
    }
    // A self-closing foreign root (`<svg/>`, `<math/>`) is an empty foreign
    // element: the browser honors the flag in foreign content, so later markup
    // is HTML again. HTML elements ignore the flag, so only foreign roots skip
    // the push.
    if (FOREIGN_CONTENT_ROOTS.has(name) && !parsed.selfClosing) foreignRoots.push(name);
    if (name === 'template') {
      // A template inside foreign content is an ordinary foreign element with
      // no inert contents, so its children are readable markup and the HTML
      // template bookkeeping below does not apply. Fail closed.
      if (foreignRoots.length > 0) return false;
      const value = attributes.get('shadowrootmode')?.toLowerCase();
      // HTML decodes character references before testing this enumerated
      // attribute. Treat entity-bearing modes as potentially open.
      const mode = value?.includes('&') ? 'open' : value;
      if (inertTemplates > 0 || (mode !== 'open' && mode !== 'closed')) {
        templates.push('inert');
        inertTemplates++;
      } else {
        templates.push(mode);
        if (mode === 'open') openRoots++;
        else closedRoots++;
      }
    }
    // PLAINTEXT is an HTML parser state. Inside foreign content the element is
    // an ordinary foreign element and later markup is still parsed, so the walk
    // keeps scanning instead of stopping here.
    if (name === 'plaintext' && foreignRoots.length === 0) return true;
    if (!RAW_TEXT_TAGS.has(name)) continue;
    const raw = readRawText(html, index, name);
    if (raw === undefined) return false;
    if (foreignRoots.length > 0) {
      // In foreign content these spellings are ordinary foreign elements whose
      // children the browser parses as markup, so the scan may only skip a
      // region that cannot contain a tag.
      if (html.slice(raw.contentStart, raw.closeStart).includes('<')) return false;
    } else if (name === 'script') {
      // `<!--` enters the script-data escaped (then double-escaped) states, so
      // the first `</script` is not necessarily the browser's close.
      if (html.slice(raw.contentStart, raw.closeStart).includes('<!--')) return false;
    }
    index = raw.end;
  }
  // An unclosed foreign-content region leaves the namespace of later markup
  // unprovable.
  if (foreignRoots.length > 0) return false;
  return templates.length === 0;
}
