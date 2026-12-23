/**
 * The parser-context text boundary: where a dynamic-text pair (and a
 * `props.children` projection) can be claimed, and the source-located refusal
 * when the authored tree would put one in a context that cannot carry it.
 */

import type {
  FunctionModelComponent,
  FunctionModelNode,
  FunctionModelRecipe,
} from '../../semantic-core/function-frontend.ts';
import { type EmitState } from './emission-state.ts';
import { diag } from './emission-text.ts';

/**
 * Parser contexts that cannot carry the generated text boundary. The split is
 * by actual parser behavior, not by a sticky ancestor:
 *
 * - RCDATA (`textarea`, `title`) and rawtext turn `<!--...-->` into literal
 *   text.
 * - `<template>` puts its children in `.content`, not `childNodes`.
 * - `<noscript>` parsing depends on the scripting flag, so the claim cannot
 *   assume the comment is a stable Comment node.
 * - The table family keeps comments in the table, but foster-parents
 *   non-whitespace text. `td`/`th` (and `caption`) are normal flow content and
 *   reset the context.
 * - In foreign content, text and children projections remain outside the
 *   admitted text boundary even though SVG elements can be claimed.
 * - Option labels retain direct text and comments. An element below an
 *   `<option>` is outside the HTML option content model: parsers disagree on
 *   whether it survives (Firefox drops a nested `<span>`), so a nested element
 *   cannot be claimed. Direct text and dynamic text remain allowed; direct
 *   dynamic text under select and optgroup stays outside the qualified
 *   contract.
 *
 * A dynamic-text slot under one of these cannot carry the boundary pair; the
 * generator refuses the component with a source-located diagnostic instead of
 * silently falling back to mount-only output. Static non-whitespace text in a
 * foster-parenting context is refused for the same reason.
 */
const TEXT_RCDATA_TAGS: ReadonlySet<string> = new Set(['textarea', 'title']);

const TEXT_RAWTEXT_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'plaintext',
]);

const TEXT_FOREIGN_TAGS: ReadonlySet<string> = new Set(['svg', 'math']);

/** Table-family tags whose non-whitespace text is foster-parented. */
const TEXT_FOSTER_TAGS: ReadonlySet<string> = new Set([
  'table',
  'colgroup',
  'col',
  'thead',
  'tbody',
  'tfoot',
  'tr',
]);

/** Cell/caption boundaries are normal flow content. */
const TEXT_TABLE_FLOW_TAGS: ReadonlySet<string> = new Set(['td', 'th', 'caption']);

const TEXT_SELECT_TAGS: ReadonlySet<string> = new Set(['select', 'optgroup', 'option']);

/** HTML "space characters": tab, LF, FF, CR, space (not JS `trim` whitespace). */
const HTML_WHITESPACE_ONLY = /^[\t\n\f\r ]*$/;

export type TextParserContext =
  | { readonly kind: 'flow' }
  | {
      readonly kind:
        | 'rcdata'
        | 'rawtext'
        | 'template'
        | 'noscript'
        | 'foreign'
        | 'foster'
        | 'select'
        | 'option-nested';
      readonly tag: string;
    };

type RestrictedTextParserContext = Exclude<TextParserContext, { readonly kind: 'flow' }>;

interface TextContextViolation {
  readonly node: FunctionModelNode;
  readonly context: RestrictedTextParserContext;
  readonly detail:
    | 'dynamic text'
    | 'static text'
    | 'a nested element'
    | 'a props.children projection';
}

interface TextContextWalker {
  readonly component: (name: string) => FunctionModelComponent | undefined;
  /** Recipes of the component whose nodes are currently being walked. */
  readonly recipes: readonly FunctionModelRecipe[];
  /** Active component/recipe path, not a global visited set: context matters. */
  readonly stack: Set<string>;
}

function textContextWalker(state: EmitState): TextContextWalker {
  return {
    component: (name) => state.componentByName.get(name),
    recipes: state.component.recipes,
    stack: new Set(),
  };
}

/**
 * The parser context a child element establishes. RCDATA/rawtext/template/
 * noscript/foreign content are sticky: every authored descendant is still
 * parsed in that mode, so an `oe:t` pair cannot be placed there. Foster
 * parenting is different: `td`, `th` and a table-level `caption` are normal
 * flow content and reset it. This is what keeps legal `<td><p>{x}</p>` out of
 * the refusal without accepting `<table>{x}</table>` or `<tr>{x}</tr>`.
 */
export function textContextForChild(context: TextParserContext, tag: string): TextParserContext {
  // Any element below an option is outside the HTML option content model;
  // Firefox's "in select" parser drops it while Chromium/WebKit may keep it.
  // Fail closed rather than let SSR bytes and the claim disagree.
  if (context.kind === 'select' && context.tag === 'option')
    return { kind: 'option-nested', tag: context.tag };
  if (context.kind === 'select' && tag === 'option') return { kind: 'select', tag };
  if (context.kind !== 'flow' && context.kind !== 'foster') return context;
  if (context.kind === 'foster') {
    if (TEXT_TABLE_FLOW_TAGS.has(tag)) {
      return tag === 'caption' && context.tag !== 'table' ? context : { kind: 'flow' };
    }
    // A template is inserted inside the table; its children live in
    // `.content`, so the template reason is more accurate than foster parenting.
    if (tag === 'template') return { kind: 'template', tag };
    if (TEXT_FOSTER_TAGS.has(tag)) return { kind: 'foster', tag };
    return context;
  }
  if (TEXT_RCDATA_TAGS.has(tag)) return { kind: 'rcdata', tag };
  if (TEXT_RAWTEXT_TAGS.has(tag)) return { kind: 'rawtext', tag };
  if (tag === 'template') return { kind: 'template', tag };
  if (tag === 'noscript') return { kind: 'noscript', tag };
  if (TEXT_FOREIGN_TAGS.has(tag)) return { kind: 'foreign', tag };
  if (TEXT_FOSTER_TAGS.has(tag)) return { kind: 'foster', tag };
  if (TEXT_TABLE_FLOW_TAGS.has(tag)) return { kind: 'flow' };
  if (TEXT_SELECT_TAGS.has(tag)) return { kind: 'select', tag };
  return context;
}

function textContextReason(context: TextParserContext): string {
  switch (context.kind) {
    case 'rcdata':
      return 'RCDATA parses comments as literal text';
    case 'rawtext':
      return 'rawtext parses comments as literal text';
    case 'template':
      return 'template content lives in .content, not childNodes';
    case 'noscript':
      return 'noscript parsing depends on the scripting flag, so comments are not stable Comment nodes';
    case 'foreign':
      return 'text boundaries in a foreign namespace (SVG/MathML) are unsupported';
    case 'foster':
      return `the HTML parser foster-parents non-whitespace text out of the table (current <${context.tag}>); the generated claim cannot find it in place`;
    case 'select':
      return 'in the select family, place dynamic text inside an option label';
    case 'option-nested':
      return 'the HTML option content model is text only; nested elements are kept or dropped differently across parsers (Firefox drops them, so the generated claim cannot match)';
    case 'flow':
      return 'this context exposes comments as Comment nodes';
  }
}

/**
 * The first text that would land in a restricted parser context, or `null`.
 * The walk crosses component references and insertion-site recipes only while
 * the current context is restricted, because the parent's parser context
 * applies to the child's emitted nodes too. A `props.children` projection under
 * such a context cannot be proven safe at the producer, so it is refused at the
 * projection source.
 *
 * `td`/`th` and table-level `caption` reset the context; table sections/rows
 * and `colgroup` keep it because their text is foster-parented. Cycles are
 * already refused by `analyzeMountGraph`; the path stack keeps this scan finite.
 */
function findTextContextViolation(
  nodes: readonly FunctionModelNode[],
  context: TextParserContext,
  walker: TextContextWalker,
): TextContextViolation | null {
  for (const node of nodes) {
    if (node.kind === 'dynamic-text') {
      if (context.kind !== 'flow' && !(context.kind === 'select' && context.tag === 'option'))
        return { node, context, detail: 'dynamic text' };
      continue;
    }
    if (node.kind === 'text') {
      // Comments and whitespace-only text survive table parsing; non-whitespace
      // static text is foster-parented just like a dynamic value would be.
      if (context.kind === 'foster' && !HTML_WHITESPACE_ONLY.test(node.value)) {
        return { node, context, detail: 'static text' };
      }
      continue;
    }
    if (node.kind === 'fragment') {
      const found = findTextContextViolation(node.children, context, walker);
      if (found !== null) return found;
      continue;
    }
    if (node.kind === 'condition') {
      // A condition branch is still emitted inside the parent's parser context
      // (the branch comments/nodes do not establish a new parsing mode), so the
      // scan must descend into both branches. Without this, a claimable
      // condition branch could put an `oe:t` pair under `<textarea>`.
      const thenFound = findTextContextViolation(node.consequent, context, walker);
      if (thenFound !== null) return thenFound;
      if (node.alternate !== null) {
        const elseFound = findTextContextViolation(node.alternate, context, walker);
        if (elseFound !== null) return elseFound;
      }
      continue;
    }
    if (node.kind === 'list') {
      // Entry bytes are still emitted inside the parent's parser context; a
      // claimable list template must not hide a text slot under textarea.
      const entries = findTextContextViolation(node.template, context, walker);
      if (entries !== null) return entries;
      continue;
    }
    if (node.kind === 'component-ref' && context.kind !== 'flow') {
      const key = `c:${node.name}`;
      if (walker.stack.has(key)) continue;
      walker.stack.add(key);
      const target = walker.component(node.name);
      // The host cannot see where an imported recipe projects its children.
      if (
        target === undefined &&
        context.kind === 'foreign' &&
        (node.childrenRecipeId !== null || node.forwardsChildren)
      ) {
        return { node, context, detail: 'a props.children projection' };
      }
      const found =
        target === undefined
          ? null
          : findTextContextViolation(target.roots, context, {
              ...walker,
              recipes: target.recipes,
            });
      walker.stack.delete(key);
      if (found !== null) return found;
      continue;
    }
    if (node.kind === 'insertion-site' && context.kind !== 'flow') {
      const key = `r:${node.recipeId}`;
      if (walker.stack.has(key)) continue;
      walker.stack.add(key);
      const recipe = walker.recipes.find((entry) => entry.id === node.recipeId);
      const found =
        recipe === undefined ? null : findTextContextViolation([recipe.target], context, walker);
      walker.stack.delete(key);
      if (found !== null) return found;
      continue;
    }
    if (node.kind === 'children-projection' && context.kind !== 'flow') {
      return { node, context, detail: 'a props.children projection' };
    }
    if (node.kind !== 'element') continue;
    const childContext = textContextForChild(context, node.tag);
    if (childContext.kind === 'option-nested')
      return { node, context: childContext, detail: 'a nested element' };
    const found = findTextContextViolation(node.children, childContext, walker);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Refuse a chunk whose text cannot be claimed in the target parser context.
 * This is a source-located compile failure, not a silent mount-only fallback:
 * the same authored component must not quietly change execution mode. The scan
 * crosses component/insertion chunks because the parent's parser context
 * applies to the child's emitted comments too.
 */
export function assertTextBoundaryContext(
  state: EmitState,
  nodes: readonly FunctionModelNode[],
): boolean {
  const violation = findTextContextViolation(nodes, { kind: 'flow' }, textContextWalker(state));
  if (violation === null) return true;
  diag(
    state,
    'OEIR_LEAF_UNSUPPORTED_TEXT_CONTEXT',
    `${violation.detail} under <${violation.context.tag}> cannot be claimed: ${textContextReason(violation.context)}`,
    violation.node.span,
  );
  return false;
}
