/**
 * UnoCSS theme-source inlining (extracted from providers/unocss.ts).
 *
 * Declared `theme` sources are plain CSS and keep their own meaning; what
 * cannot travel verbatim is resolved here through real parsers (postcss and
 * postcss-value-parser): every `@import` occurrence is inlined under its own
 * conditions (layer/supports/media, CSS Cascade order), relative `url()`
 * targets are rebased onto the generated sheet base, and Tailwind's `@theme`
 * at-rule fails closed because nothing in this adapter compiles it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'pathe';
import { PresetErrorCode, buildError } from '../../../internal/error-codes.ts';
import { generatedSheetBase } from '../generated-sheets.ts';

/**
 * The CSS parser and the value parser. Both are CommonJS packages resolved
 * from THIS package's own dependency tree (the same seam the peers below use),
 * and both are real parsers: the document grammar (at-rules, declarations,
 * comments, strings, escapes) belongs to postcss, and the grammar inside a
 * value (an `@import` prelude, a `url()` argument) belongs to
 * postcss-value-parser. Nothing in this module scans CSS text by hand.
 */
const requireFromHere = createRequire(import.meta.url);
const postcss = requireFromHere('postcss') as typeof import('postcss');
const parseValue = requireFromHere('postcss-value-parser') as typeof import('postcss-value-parser');

/** The postcss AST types this module walks, read off the parser's own surface. */
type CssRoot = ReturnType<typeof postcss.parse>;
type CssAtRule = ReturnType<typeof postcss.atRule>;
type CssChildNode = CssRoot['nodes'][number];

/** One node of a parsed CSS value, in the shape the value parser hands back. */
interface CssValueNode {
  readonly type: 'word' | 'string' | 'div' | 'space' | 'function' | 'comment' | 'unicode-range';
  value: string;
  quote?: string;
  /** The whitespace a separator or function wraps (`: x`, `( … )`). */
  before?: string;
  after?: string;
  nodes?: CssValueNode[];
}

/** The `@theme` at-rule Tailwind compiles; UnoCSS has no such transform. */
const TAILWIND_THEME_AT_RULE = '@theme';

/**
 * Include one declared theme source, resolving the two things that cannot
 * travel verbatim: its `@import`s and its relative `url()` targets.
 *
 * IMPORTS. A token file composes other token files (`@import
 * 'open-props/style'`, `@import './colors.css'`), and the browser cannot
 * resolve a bare specifier — so each import is resolved through the CSS rule
 * first (a string URL in a stylesheet is relative to that stylesheet, dot or
 * no dot: `@import 'colors.css'` is the sibling file) and then through the
 * platform resolver (bare specifiers from the app root, relative ones against
 * their importer), and inlined depth-first, in the order the file states them.
 * This is a resolution step, not a CSS transform: nothing inside the imported
 * text is rewritten except the two facts below.
 *
 * The document grammar is read by postcss, so the shapes a text scan cannot
 * tell apart are distinct nodes here: a comment is a comment, a declaration's
 * string value is a value, and an at-rule is an at-rule. `@import './x.css'`
 * spelled inside a `content:` string is data; `@theme` spelled inside a
 * comment is prose; neither is syntax, and neither is processed. (The first
 * resolver matched `@import` with a regular expression over blanked text and
 * rewrote a string's content into resolved CSS — the failure a real parser
 * makes unreachable.)
 *
 * EVERY OCCURRENCE. Per CSS Cascade 5's import processing, every `@import`
 * OCCURRENCE participates independently: the sheet is constructed once per
 * occurrence, at its own position, under its own conditions. The same file
 * imported into two layers lands in both — so a repeat is inlined again, and
 * only the read is shared (the byte cache below). The one termination the
 * spec's model never reaches is a cycle, a file reached while its own chain is
 * still reading it; that chain is cut, and the cut is recorded in the sheet.
 * The first resolver conflated the two facts and deduplicated by file, which
 * left `@import './child.css' layer(b)` after `layer(a)` delivering an empty
 * layer — not what the source says.
 *
 * CONDITIONS. An `@import` prelude is `@import <url> [layer |
 * layer(name)]? [supports(cond)]? <media-query-list>? ;` and its conditions
 * are part of its meaning: the child's rules are inlined wrapped in the
 * at-rules those conditions denote — `layer` outermost, then `supports`, then
 * `media`, the nesting CSS Cascade defines. Matching only the bare form (as
 * this resolver first did) left `@import './child.css' layer(tokens)`
 * untouched: the child's tokens never reached the sheet at all.
 *
 * URL TARGETS. A theme source that paints with a file next to itself
 * (`url('./swatch.svg')`) states that file relative to ITS OWN directory, but
 * the sheet it is inlined into is delivered from the framework's compile base
 * (`{@linkcode generatedSheetBase}` in build, the same `/.openElement/` URL
 * namespace in dev) — a target left as written would be a request nothing
 * answers. Every relative target that names a file on disk is therefore
 * rebased onto the compile base, where the shared generated-sheet emitter
 * emits the referenced bytes as a real asset of the build and resolves the
 * reference to that asset's URL. Data URLs, fragments, root-absolute and
 * scheme targets are not this rebase's to move; a relative target that names
 * no file is left exactly as written rather than invented.
 *
 * The one shape this adapter cannot honour is Tailwind's `@theme` at-rule
 * (nothing here compiles it, so the roles it declares would be silently
 * absent), and it fails closed naming both supported shapes.
 */
export function readThemeSource(
  root: string,
  source: string,
  state: InlineState = newInlineState(),
): string {
  return inlineThemeFile(root, resolveThemeSource(root, source), source, state).toString();
}

/**
 * The two walk facts: which files the current chain is still reading (the
 * cycle guard), and the bytes already read (shared between import occurrences
 * — the read may be reused, the semantics may not be dropped).
 */
interface InlineState {
  /** Files on the current chain — a second visit is a cycle. */
  readonly active: Set<string>;
  /** Files whose bytes were read — a repeat re-parses, never re-reads. */
  readonly cache: Map<string, string>;
}

export function newInlineState(): InlineState {
  return { active: new Set(), cache: new Map() };
}

/**
 * Parse one theme file into a processed tree: imports inlined, url targets
 * rebased, `@theme` refused. Returns the tree so an import site can splice the
 * child's nodes under its own conditions; the walk's entry point stringifies.
 */
function inlineThemeFile(root: string, file: string, source: string, state: InlineState): CssRoot {
  // A cycle is a file reached while it is still being read; a repeat is one
  // reached again from a finished branch. Only the first stops here, and it is
  // recorded in the sheet rather than followed forever.
  if (state.active.has(file)) {
    const cut = postcss.root();
    cut.append(
      postcss.comment({
        text: `circular @import skipped: ${source}`,
        // The stringifier renders raws.left/right around the text; the
        // padding lives there, not in the text, or it doubles.
        raws: { left: ' ', right: ' ' },
      }),
    );
    return cut as CssRoot;
  }
  state.active.add(file);
  try {
    let text = state.cache.get(file);
    if (text === undefined) {
      text = readFileSync(file, 'utf8');
      state.cache.set(file, text);
    }
    let tree: CssRoot;
    try {
      tree = postcss.parse(text, { from: file }) as CssRoot;
    } catch (cause) {
      throw buildError(
        PresetErrorCode.UNOCSS_THEME_SOURCE_INCOMPATIBLE,
        `[unocss] the declared style source "${source}" is not parseable CSS ` +
          `(${cause instanceof Error ? cause.message : String(cause)}). Theme sources are ` +
          'inlined through a real CSS parser, so a file it cannot parse cannot reach the sheet.',
        { cause: cause instanceof Error ? cause : undefined },
      );
    }
    // Tailwind's `@theme` is an AT-RULE. A real `@theme { … }` block anywhere
    // in the source is the one shape this adapter cannot honour, and it fails
    // closed; a comment and a string value are different node types, and a
    // real parser never confuses them.
    tree.walkAtRules((node) => {
      if (node.name.toLowerCase() !== 'theme') return;
      throw buildThemeSourceIncompatible(source);
    });
    // Root-level `@import` at-rules, in document order; each occurrence is
    // replaced in place by its resolution (a comment naming it, then the
    // child's rules under the prelude's conditions).
    for (const node of [...tree.nodes]) {
      if (node.type !== 'atrule' || node.name.toLowerCase() !== 'import') continue;
      inlineImportAtRule(root, node as CssAtRule, file, state);
    }
    rebaseThemeUrls(tree, root, file);
    return tree;
  } finally {
    state.active.delete(file);
  }
}

/** The coded refusal for a source that carries Tailwind's `@theme` at-rule. */
function buildThemeSourceIncompatible(source: string) {
  return buildError(
    PresetErrorCode.UNOCSS_THEME_SOURCE_INCOMPATIBLE,
    `[unocss] the declared style source "${source}" carries Tailwind's ` +
      `\`${TAILWIND_THEME_AT_RULE}\` at-rule, which UnoCSS does not compile — the roles it ` +
      'declares would be silently absent from the document sheet. UnoCSS accepts (a) ' +
      'plain-CSS token files (`:root { --color-…: … }`, e.g. Open Props) as `theme` ' +
      'sources, and (b) the role table in `uno.config.ts`’s own `theme` key.',
  );
}

/**
 * Replace one `@import` at-rule with its resolution. The statement's
 * prelude is read by the value parser (strings, `url()` functions, escapes and
 * all); a prelude this reader cannot parse is left exactly as written — the
 * browser owns the diagnostic, and rewriting what was not understood is how
 * CSS gets corrupted.
 */
function inlineImportAtRule(
  root: string,
  atRule: CssAtRule,
  importer: string,
  state: InlineState,
): void {
  const prelude = parseValue(atRule.params) as unknown as { nodes: CssValueNode[] };
  const nodes = prelude.nodes;
  let index = 0;
  const nextMeaningful = (): CssValueNode | undefined => {
    while (index < nodes.length && nodes[index]!.type === 'space') index += 1;
    return nodes[index];
  };
  const specifier = readImportSpecifier(nextMeaningful());
  if (specifier === undefined || specifier === '') return;
  index += 1;
  // A scheme URL, a protocol-relative URL or a root-absolute URL is not this
  // device's to resolve: the browser owns it and it stays exactly as written.
  if (/^[a-z][a-z0-9+.-]*:/i.test(specifier) || specifier.startsWith('//')) return;
  if (specifier.startsWith('/')) return;
  const conditions = readImportConditions(nodes, index);
  const resolved = resolveThemeSource(root, specifier, dirname(importer));
  const child = inlineThemeFile(root, resolved, specifier, state);
  // The child's rules, wrapped in the at-rules the conditions denote (layer
  // outermost, then supports, then media — the nesting CSS Cascade defines),
  // replace the import statement; a comment records what was resolved, so the
  // sheet's own text shows the resolution instead of a live statement.
  let payload: CssChildNode[] = child.nodes.map((node) => node.clone());
  if (conditions.media !== undefined) {
    const media = postcss.atRule({ name: 'media', params: conditions.media });
    media.append(payload);
    payload = [media as CssChildNode];
  }
  if (conditions.supports !== undefined) {
    const supports = postcss.atRule({ name: 'supports', params: `(${conditions.supports})` });
    supports.append(payload);
    payload = [supports as CssChildNode];
  }
  if (conditions.layer !== undefined) {
    const layer = postcss.atRule({
      name: 'layer',
      params: conditions.layer === true ? '' : conditions.layer,
    });
    layer.append(payload);
    payload = [layer as CssChildNode];
  }
  const provenance = postcss.comment({
    text: `@import '${specifier}'`,
    // The stringifier renders raws.left/right around the text; the padding
    // lives there, not in the text, or it doubles.
    raws: { left: ' ', right: ' ' },
  });
  provenance.raws.before = atRule.raws.before;
  if (payload.length > 0) payload[0]!.raws.before = '\n';
  atRule.replaceWith(provenance, ...payload);
}

/** The URL or string of an `@import` prelude's first meaningful node. */
function readImportSpecifier(node: CssValueNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (node.type === 'string') return node.value;
  if (node.type === 'function' && node.value.toLowerCase() === 'url') {
    const inner = (node.nodes ?? []).filter((item) => item.type !== 'space');
    if (inner.length === 1 && (inner[0]!.type === 'string' || inner[0]!.type === 'word')) {
      return inner[0]!.value;
    }
  }
  return undefined;
}

/** The conditions one `@import` prelude carries, in the order it carries them. */
interface ImportConditions {
  /** `layer` (the anonymous form) or `layer(name)`. */
  readonly layer?: string | true;
  /** The `supports(...)` condition, without the parentheses that wrapped it. */
  readonly supports?: string;
  /** Whatever followed: a media query list. */
  readonly media?: string;
}

/**
 * Read an `@import` prelude's conditions off the parsed value: `layer` (word
 * or function) first, then `supports(...)`, then whatever follows as the media
 * query list. Nodes the grammar does not place land in `media` and are carried
 * through verbatim rather than dropped.
 */
function readImportConditions(nodes: CssValueNode[], from: number): ImportConditions {
  const conditions: { layer?: string | true; supports?: string; media?: string } = {};
  let index = from;
  const meaningful = (): CssValueNode | undefined => {
    while (index < nodes.length && nodes[index]!.type === 'space') index += 1;
    return nodes[index];
  };
  let node = meaningful();
  if (node?.type === 'word' && node.value.toLowerCase() === 'layer') {
    conditions.layer = true;
    index += 1;
    node = meaningful();
  } else if (node?.type === 'function' && node.value.toLowerCase() === 'layer') {
    const name = serializeCssValue(node.nodes ?? []).trim();
    conditions.layer = name === '' ? true : name;
    index += 1;
    node = meaningful();
  }
  if (node?.type === 'function' && node.value.toLowerCase() === 'supports') {
    conditions.supports = serializeCssValue(node.nodes ?? []).trim();
    index += 1;
  }
  const media = serializeCssValue(nodes.slice(index)).trim();
  if (media !== '') conditions.media = media;
  return conditions;
}

/**
 * Serialize parsed value nodes back to CSS text. The parser preserved the
 * source's whitespace and quoting as nodes (a separator keeps the spaces
 * around it in `before`/`after`, a function the ones inside its parentheses),
 * so this is a walk of the AST, not a scan of text: words, strings,
 * separators, raw whitespace runs, and functions (named or the anonymous
 * `(...)` grouping) round-trip exactly.
 */
function serializeCssValue(nodes: readonly CssValueNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'space' || node.type === 'word' || node.type === 'unicode-range') {
      out += node.value;
    } else if (node.type === 'div') {
      out += `${node.before ?? ''}${node.value}${node.after ?? ''}`;
    } else if (node.type === 'string') {
      out += `${node.quote ?? '"'}${node.value}${node.quote ?? '"'}`;
    } else if (node.type === 'comment') {
      out += `/*${node.value}*/`;
    } else if (node.type === 'function') {
      out += `${node.value}(${node.before ?? ''}${serializeCssValue(node.nodes ?? [])}${
        node.after ?? ''
      })`;
    } else {
      out += node.value;
    }
  }
  return out;
}

/**
 * Rebase every relative `url()` target of one theme file onto the sheet's
 * compile base. The target a source states is relative to ITS directory; the
 * inlined sheet is delivered from {@linkcode generatedSheetBase}. A target is
 * rebased only when the file it names exists — a relative target that names
 * nothing is left exactly as written, never invented into a different lie.
 */
function rebaseThemeUrls(tree: CssRoot, root: string, file: string): void {
  const urlBase = generatedSheetBase(root);
  tree.walkDecls((decl) => {
    const parsed = parseValue(decl.value) as unknown as { nodes: CssValueNode[] };
    let changed = false;
    for (const node of parsed.nodes) {
      if (node.type !== 'function' || node.value.toLowerCase() !== 'url') continue;
      const inner = (node.nodes ?? []).filter((item) => item.type !== 'space');
      if (inner.length !== 1) continue;
      const item = inner[0]!;
      if (item.type !== 'string' && item.type !== 'word') continue;
      const target = item.value;
      if (!isRelativeUrlTarget(target)) continue;
      const { path, suffix } = splitUrlSuffix(target);
      const unescaped = path.replaceAll(/\\(.)/g, '$1');
      let resolvedFile = resolve(dirname(file), unescaped);
      if (!existsSync(resolvedFile) && /%[0-9a-f]{2}/i.test(unescaped)) {
        // A url() target is a URL: a file name with a space (or any other
        // percent-encoded byte) is spelled encoded. Decode only when the raw
        // spelling names nothing, so a file literally called `a%20b.svg` keeps
        // the raw answer; a malformed escape is not this rebase's to guess at.
        try {
          const decoded = resolve(dirname(file), decodeURIComponent(unescaped));
          if (existsSync(decoded)) resolvedFile = decoded;
        } catch {
          // Not a valid escape sequence: leave the target exactly as written.
        }
      }
      if (!existsSync(resolvedFile)) continue;
      const rebased = relative(urlBase, resolvedFile);
      if (rebased === '') continue;
      const quote = item.type === 'string' && item.quote !== undefined ? item.quote : '"';
      node.nodes = [
        {
          type: 'string',
          value: escapeCssString(`${rebased}${suffix}`, quote),
          quote,
        },
      ];
      changed = true;
    }
    if (!changed) return;
    decl.value = serializeCssValue(parsed.nodes);
    // postcss prefers a declaration's raw value (raws.value.raw) over `value`
    // when serializing; the rewrite must be what reaches the sheet.
    delete decl.raws.value;
  });
}

/** True for a `url()` target a relative rebase owns (see the module doc). */
function isRelativeUrlTarget(target: string): boolean {
  return (
    target !== '' &&
    !target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.startsWith('data:') &&
    !target.startsWith('#') &&
    !/^[a-z][a-z0-9+.-]*:/i.test(target)
  );
}

/** A target's path part and its trailing query/fragment, kept verbatim. */
function splitUrlSuffix(target: string): { path: string; suffix: string } {
  const cut = target.search(/[?#]/);
  return cut === -1
    ? { path: target, suffix: '' }
    : { path: target.slice(0, cut), suffix: target.slice(cut) };
}

/** Escape one path for the CSS string it is written into. */
function escapeCssString(value: string, quote: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
}

/**
 * Resolve one theme-source path: relative paths against their importer, bare
 * and absolute specifiers through the app root's own resolver (so a package
 * CSS subpath resolves by the package's declared `exports`, exactly as any
 * other import of it would).
 *
 * CSS RELATIVITY. Inside a stylesheet a string URL is relative to that
 * stylesheet by default, and the dot-less spelling is the same URL:
 * `@import 'props.media.css'` names the sibling file exactly like
 * `@import './props.media.css'`. An @import IN a theme file therefore tries
 * its importer first; the platform resolver answers the shapes CSS cannot
 * (a bare package subpath, an app-root-relative path). Without the
 * importer-first step a legal CSS file (Open Props' own modular sources are
 * the shipped example) was read as a package specifier and failed the whole
 * compile.
 */
function resolveThemeSource(root: string, source: string, importer?: string): string {
  if (source.startsWith('.') || isAbsolute(source)) {
    const file = importer === undefined ? resolve(root, source) : resolve(importer, source);
    if (!existsSync(file)) {
      throw buildError(
        PresetErrorCode.TAILWIND_SOURCE_UNRESOLVED,
        `[unocss] the declared style source "${source}" cannot be read (resolved: ${file}).`,
      );
    }
    return file;
  }
  if (importer !== undefined) {
    const sibling = resolve(importer, source);
    if (existsSync(sibling)) return sibling;
  }
  try {
    return createRequire(join(root, 'package.json')).resolve(source);
  } catch {
    const file = resolve(root, source);
    if (existsSync(file)) return file;
    throw buildError(
      PresetErrorCode.TAILWIND_SOURCE_UNRESOLVED,
      `[unocss] the declared style source "${source}" cannot be resolved` +
        (importer === undefined ? '' : ` from its stylesheet (${importer})`) +
        ` from the project root ${root} (neither a file beside the importing stylesheet, a ` +
        'package subpath, nor an app-relative path). Declare a shipped package CSS file or ' +
        'an app-relative path.',
    );
  }
}
