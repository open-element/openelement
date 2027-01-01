/**
 * Read opening tags from serialized HTML. The build's island manifest and
 * the document bootstrap both consume this walk, including the contents of
 * declarative shadow roots. It does not run a second render.
 *
 * The walk is a scan, not a tokenizer. Wherever it cannot prove which token
 * region the browser is in, it returns false so the bootstrap caller keeps
 * the client instead of shipping zero-JS over authored script: comment ends,
 * foreign content (SVG/MathML) raw-text spellings, CDATA sections,
 * script-data escaped states, and the HTML child regions of foreign-content
 * integration points (see below).
 */
import { VOID_TAGS } from '@openelement/protocol/void-tags';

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

// The raw-text close searches share one precompiled pattern per raw-text tag;
// every use resets `lastIndex` before calling `exec`.
const RAW_TEXT_CLOSE_RE = new Map<string, RegExp>();
for (const tagName of RAW_TEXT_TAGS) {
  RAW_TEXT_CLOSE_RE.set(tagName, new RegExp(`</${tagName}(?=[\\t\\n\\f\\r />])`, 'gi'));
}

// Comment-end search is global and stateful: reset `lastIndex` before every
// use. Each helper below is synchronous and never re-enters another regex user,
// so one module-level instance is safe.
const COMMENT_CLOSE_RE = /--!?>/g;

function isAsciiSpace(code: number): boolean {
  return code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
}

function isAttrNameStop(code: number): boolean {
  return (
    isAsciiSpace(code) ||
    code === 34 || // "
    code === 39 || // '
    code === 47 || // /
    code === 60 || // <
    code === 61 || // =
    code === 62 // >
  );
}

/** SVG and MathML roots: inside them the raw-text spellings above are markup. */
const FOREIGN_CONTENT_ROOTS = new Set(['svg', 'math']);

// A bare tag is context-free only outside parser state transitions. Keep
// this vocabulary beside the walk so callers need no parallel tag lists.
export const contextTags: readonly string[] = [
  ...RAW_TEXT_TAGS,
  ...FOREIGN_CONTENT_ROOTS,
  'template',
  'plaintext',
];

/**
 * Foreign elements whose children the parser processes as HTML again: the SVG
 * HTML integration points and the MathML text integration points. An embedded
 * document written inside one of these is a real browsing context (the frame's
 * `iframe` is an HTML element), so the walk must scan the children with HTML
 * rules instead of skipping them as foreign markup.
 */
const SVG_INTEGRATION_POINTS = new Set(['title', 'desc', 'foreignobject']);
const MATHML_TEXT_INTEGRATION_POINTS = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);

/**
 * The only `annotation-xml` encodings the parser treats as an HTML integration
 * point. It compares the attribute after character-reference decoding, so a
 * value carrying a reference is unreadable from a plain scan.
 */
const HTML_INTEGRATION_POINT_ENCODINGS = new Set(['text/html', 'application/xhtml+xml']);

// HTML void elements (the canonical protocol vocabulary, imported above never
// copied: V1-03) never take children, so they keep an integration point's child
// region provable — the browser closes them at the start tag.

type ForeignNamespace = 'svg' | 'math';

/**
 * One open foreign root. In foreign content a nested `math` inside `svg` stays
 * SVG-namespaced (the parser gives a foreign element the adjusted current
 * node's namespace), so the tag name alone does not say which integration
 * points its children have.
 */
interface ForeignRoot {
  name: string;
  namespace: ForeignNamespace;
}

/**
 * The HTML child region of one open integration point. `depth` is the foreign
 * root count when the region opened: a new `svg`/`math` inside the region
 * starts a foreign subtree, and only when that subtree closes does the browser
 * route tokens back through the region's HTML rules. `unprovable` records that
 * the region contains markup whose close a linear scan cannot follow, so the
 * region's own close cannot be proven either.
 */
interface HtmlRegion {
  tag: string;
  depth: number;
  unprovable: boolean;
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
  const close = RAW_TEXT_CLOSE_RE.get(tagName);
  if (close === undefined) return undefined;
  close.lastIndex = from;
  const match = close.exec(html);
  if (!match) return undefined;
  const parsed = readAttributes(html, close.lastIndex);
  if (!parsed) return undefined;
  return { contentStart: from, closeStart: match.index, end: parsed.end };
}

function isAsciiLetter(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

/** The scan admits only [A-Za-z][A-Za-z0-9:._-]*. */
function readTagNameEnd(html: string, start: number): number {
  if (!isAsciiLetter(html.charCodeAt(start))) return start;
  for (let end = start + 1; end < html.length; end++) {
    const code = html.charCodeAt(end);
    if (isAsciiLetter(code) || (code >= 48 && code <= 57)) continue;
    // The remaining punctuation is ':', '.', '_' and '-'.
    if (code === 58 || code === 46 || code === 95 || code === 45) continue;
    return end;
  }
  return html.length;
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
  const attributes = new Map<string, string>();
  const len = html.length;
  let index = from;
  while (index < len) {
    const sepStart = index;
    while (index < len && (isAsciiSpace(html.charCodeAt(index)) || html.charCodeAt(index) === 47)) {
      index += 1;
    }
    if (index >= len) return undefined;
    if (html.charCodeAt(index) === 62) {
      return {
        attributes,
        end: index + 1,
        // Only a `/` immediately before `>` enters the self-closing start tag
        // state: `<svg a="b"/>` and `<svg a/>` self-close, while `<svg / >`
        // and `<svg href=x/>` do not (Chromium keeps later markup foreign).
        selfClosing: index > sepStart && html.charCodeAt(index - 1) === 47,
      };
    }

    const nameStart = index;
    while (index < len && !isAttrNameStop(html.charCodeAt(index))) index += 1;
    if (index === nameStart) return undefined;
    const name = html.slice(nameStart, index).toLowerCase();

    const afterName = index;
    let value = '';
    while (index < len && isAsciiSpace(html.charCodeAt(index))) index += 1;
    if (index < len && html.charCodeAt(index) === 61) {
      index += 1;
      while (index < len && isAsciiSpace(html.charCodeAt(index))) index += 1;
      const quote = index < len ? html.charCodeAt(index) : -1;
      if (quote === 34 || quote === 39) {
        const close = html.indexOf(quote === 34 ? '"' : "'", index + 1);
        if (close === -1) {
          index = afterName;
        } else {
          value = html.slice(index + 1, close);
          index = close + 1;
        }
      } else {
        const valueStart = index;
        while (
          index < len &&
          !isAsciiSpace(html.charCodeAt(index)) &&
          html.charCodeAt(index) !== 62
        ) {
          index += 1;
        }
        if (index === valueStart) {
          index = afterName;
        } else {
          value = html.slice(valueStart, index);
        }
      }
    } else {
      index = afterName;
    }

    if (!attributes.has(name)) attributes.set(name, value);
  }
  return undefined;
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
  const close = COMMENT_CLOSE_RE;
  close.lastIndex = content;
  const match = close.exec(html);
  if (!match) return undefined;
  const nested = html.indexOf('<!--', content);
  if (nested >= 0 && nested < match.index) return undefined;
  return match.index + match[0].length;
}

/**
 * Classify a foreign element against the parser's integration points (#1825
 * follow-up). `html` means its children are parsed as HTML and a real
 * `iframe`/`frame`/`object`/`embed` written there must stay visible to the
 * walk; `unprovable` means a character reference in the deciding `encoding`
 * attribute could still turn the element into one, so the caller fails closed.
 */
function integrationPoint(
  name: string,
  attributes: ReadonlyMap<string, string> | undefined,
  namespace: ForeignNamespace,
): 'html' | 'none' | 'unprovable' {
  if (namespace === 'svg') return SVG_INTEGRATION_POINTS.has(name) ? 'html' : 'none';
  if (MATHML_TEXT_INTEGRATION_POINTS.has(name)) return 'html';
  if (name !== 'annotation-xml') return 'none';
  const encoding = attributes?.get('encoding');
  if (encoding === undefined) return 'none';
  if (encoding.includes('&')) return 'unprovable';
  return HTML_INTEGRATION_POINT_ENCODINGS.has(encoding.toLowerCase()) ? 'html' : 'none';
}

/**
 * Return false when authored markup cannot be read confidently. The
 * bootstrap caller can retain the client for that document; the manifest
 * caller keeps the definite tags it already observed.
 */
export function visitRenderedTags(
  html: string,
  visit: (tag: RenderedTag, openingEnd: number, openingStart: number) => boolean | void,
): boolean {
  return scanRenderedTags(html, (name, attributes, inOpenShadow, end, start) =>
    visit({ name, attributes: attributes ?? new Map(), inOpenShadow }, end, start),
  );
}

/**
 * The request-time bootstrap and the manifest only inspect tags. Pass the
 * fields directly so bare tags allocate neither a tag object nor an empty Map.
 * Visitors retaining a full tag use visitRenderedTags for distinct attributes.
 */
export function scanRenderedTags(
  html: string,
  visit: (
    name: string,
    attributes: ReadonlyMap<string, string> | undefined,
    inOpenShadow: boolean,
    openingEnd: number,
    openingStart: number,
  ) => boolean | void,
): boolean {
  let index = 0;
  const templates: Array<'inert' | 'open' | 'closed'> = [];
  let inertTemplates = 0;
  const foreignRoots: ForeignRoot[] = [];
  const htmlRegions: HtmlRegion[] = [];
  let openRoots = 0;
  let closedRoots = 0;
  /**
   * Whether the browser parses the next token with the HTML rules: outside
   * foreign content, or inside an integration point's child region that is not
   * currently superseded by a nested foreign subtree.
   */
  const htmlContent = () =>
    htmlRegions.length === 0
      ? foreignRoots.length === 0
      : foreignRoots.length === htmlRegions[htmlRegions.length - 1]!.depth;
  const closeTemplate = () => {
    const mode = templates.pop();
    if (mode === 'inert') inertTemplates--;
    if (mode === 'open') openRoots--;
    if (mode === 'closed') closedRoots--;
  };
  /** Drop regions that were nested inside foreign roots that just closed. */
  const popDetachedRegions = () => {
    while (
      htmlRegions.length > 0 &&
      htmlRegions[htmlRegions.length - 1]!.depth > foreignRoots.length
    ) {
      htmlRegions.pop();
    }
  };
  while (index < html.length) {
    const start = html.indexOf('<', index);
    if (start < 0) break;
    const next = html[start + 1];
    if (next === '!' || next === '?') {
      if (html.startsWith('<!--', start)) {
        const end = readCommentEnd(html, start);
        if (end === undefined) return false;
        index = end;
        continue;
      }
      // A CDATA section is recognized only while the adjusted current node is
      // not an HTML element; after a breakout the same bytes are a bogus
      // comment ending at the first `>`, after which markup is live. This scan
      // does not track that namespace history, so the region is unreadable
      // either way: fail closed. Every DOCTYPE and bogus-comment state ends at
      // the first `>`.
      if (html.startsWith('<![CDATA[', start)) return false;
      const end = html.indexOf('>', start + 2);
      if (end < 0) return false;
      index = end + 1;
      continue;
    }
    const closing = next === '/';
    const nameStart = start + (closing ? 2 : 1);
    const nameEnd = readTagNameEnd(html, nameStart);
    if (nameEnd === nameStart) {
      index = start + 1;
      continue;
    }
    // A bare HTML end tag has no effect outside templates and foreign roots.
    // Other endings still need the attribute parser to prove their boundary.
    const bare = html[nameEnd] === '>';
    if (bare && closing && templates.length === 0 && foreignRoots.length === 0) {
      index = nameEnd + 1;
      continue;
    }
    const parsed = bare ? undefined : readAttributes(html, nameEnd);
    if (!bare && !parsed) return false;
    const name = html.slice(nameStart, nameEnd).toLowerCase();
    const attributes = parsed?.attributes;
    index = parsed?.end ?? nameEnd + 1;
    const htmlRules = htmlContent();
    if (closing) {
      if (htmlRules) {
        if (htmlRegions.length > 0) {
          const region = htmlRegions[htmlRegions.length - 1]!;
          // Inside an integration point's HTML children the browser routes end
          // tags through the HTML rules, where `</svg>`/`</math>` is ignored or
          // pops only HTML elements. The one provable case is the region's own
          // close: the integration point is the adjusted current node (not an
          // HTML element), so a matching `</svg>`/`</math>` runs the foreign
          // end-tag loop and pops the region and the root.
          if (FOREIGN_CONTENT_ROOTS.has(name)) {
            const root = foreignRoots[foreignRoots.length - 1];
            // An open child of the region would make the browser ignore the
            // root close; nested foreign subtrees or markup the scan cannot
            // follow leave the state unreadable.
            if (region.unprovable || root === undefined || root.name !== name) return false;
            htmlRegions.pop();
            foreignRoots.pop();
            popDetachedRegions();
            continue;
          }
          if (region.tag === name) {
            // The integration point closes only when no child markup could
            // still be open and no nested foreign root is still open above it.
            if (region.unprovable || foreignRoots.length !== region.depth) return false;
            htmlRegions.pop();
          }
          continue;
        }
        if (name === 'template') closeTemplate();
        continue;
      }
      // An end tag naming an open integration point pops through the nested
      // foreign elements above it (the parser's foreign end-tag loop), which
      // the scan does not model, so the region states are unreadable.
      for (const region of htmlRegions) if (region.tag === name) return false;
      const root = foreignRoots[foreignRoots.length - 1];
      if (root !== undefined && root.name === name) {
        foreignRoots.pop();
        popDetachedRegions();
      }
      if (name === 'template') closeTemplate();
      continue;
    }
    if (
      inertTemplates === 0 &&
      visit(name, attributes, openRoots > 0 && closedRoots === 0, index, start) === false
    ) {
      return true;
    }
    if (name === 'template') {
      // A template inside foreign content is an ordinary foreign element with
      // no inert contents, so its children are readable markup and the HTML
      // template bookkeeping below does not apply. Fail closed.
      if (foreignRoots.length > 0) return false;
      const value = attributes?.get('shadowrootmode')?.toLowerCase();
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
      continue;
    }
    const foreignRoot = htmlRules ? undefined : foreignRoots[foreignRoots.length - 1];
    if (foreignRoot) {
      const point = integrationPoint(name, attributes, foreignRoot.namespace);
      if (point === 'unprovable') return false;
      if (point === 'html') {
        // A self-closing integration point is empty; its children region never
        // opens, so later markup is still foreign.
        if (!parsed?.selfClosing) {
          htmlRegions.push({ tag: name, depth: foreignRoots.length, unprovable: false });
        }
        continue;
      }
      // A self-closing foreign element takes no children, so no content region
      // exists to skip as raw text.
      if (parsed?.selfClosing) continue;
    }
    if (FOREIGN_CONTENT_ROOTS.has(name)) {
      // An HTML-context foreign root honors the self-closing flag too, so
      // `<svg/>`/`<math/>` take no children and leave the scan in HTML content.
      if (parsed?.selfClosing) continue;
      // The parser keeps a foreign element in the adjusted current node's
      // namespace, with one exception: an `svg` start tag whose adjusted
      // current node is a MathML `annotation-xml` is routed through the HTML
      // rules and becomes SVG. The scan does not track element nesting, so it
      // cannot tell whether that annotation-xml is the parent; treating the
      // subtree as MathML (`<math><svg>`) would misread its SVG integration
      // points, so the subtree is unreadable. Every other cross-namespace root
      // keeps the enclosing namespace and is modelled correctly.
      if (name === 'svg' && foreignRoot?.namespace === 'math') return false;
      // A foreign element inherits the adjusted current node's namespace; an
      // HTML-created root takes its tag name's namespace.
      const namespace = foreignRoot?.namespace ?? (name as ForeignNamespace);
      foreignRoots.push({ name, namespace });
      // A nested foreign subtree is markup whose structure the region's close
      // cannot prove anymore.
      if (htmlRules && htmlRegions.length > 0) {
        htmlRegions[htmlRegions.length - 1]!.unprovable = true;
      }
      continue;
    }
    // PLAINTEXT is an HTML parser state. Inside foreign content the element is
    // an ordinary foreign element and later markup is still parsed, so the walk
    // keeps scanning instead of stopping here.
    if (name === 'plaintext' && !foreignRoot) return true;
    if (!RAW_TEXT_TAGS.has(name)) {
      // A child element whose close the scan cannot follow may still be open
      // when the integration point's end tag arrives, so that close is not
      // provable. Void elements cannot be open and raw-text ones are skipped
      // below, so both keep the region provable.
      if (htmlRules && htmlRegions.length > 0 && !VOID_TAGS.has(name)) {
        htmlRegions[htmlRegions.length - 1]!.unprovable = true;
      }
      continue;
    }
    const raw = readRawText(html, index, name);
    if (raw === undefined) return false;
    if (foreignRoot) {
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
  // An unclosed foreign-content (or integration point child) region leaves the
  // namespace of later markup unprovable.
  if (foreignRoots.length > 0) return false;
  return templates.length === 0;
}
