/**
 * Claim-period leaf writes and structural assertions.
 *
 * Split from `claim-emission.ts` (Alpha18 L1): these are the primitives a
 * claimed NODE emits for itself — the dynamic-text slot compare-write, the
 * static attribute seed, the HTML/SVG namespace assertions and the M07b static
 * directory adoption. They are read-only over the borrowed DOM except for the
 * explicit compare-writes, and none of them recurses into the claim walk.
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionModelComponent,
  type FunctionModelNode,
  type FunctionModelAttribute,
} from '../../semantic-core/function-frontend.ts';
import { BOOLEAN_ATTRIBUTES } from '../../semantic-core/attribute-classification.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, pushParts, push, type SpanLike, originArgs } from './emission-text.ts';
import { MOUNT_HOST, SVG_NAMESPACE } from './emission-names.ts';
import {
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './attribute-channels.ts';
import {
  declaredStaticLiteral,
  type ElementContext,
  elementContext,
  namespaceCode,
  childContext,
  staticChildDirectory,
} from './structure-directory.ts';
import { referencedRecipeIds } from './structure-emission-view.ts';

/**
 * Claim-period dynamic-text slot write. The slot is a boundary pair plus an
 * optional Text node: `null` means the server wire carried no text (an empty
 * value), so an equal client value is a no-op and a non-empty one lazily
 * inserts the slot's single Text before the closing marker. An existing Text
 * is value-compared; it is never split, merged, normalized or removed.
 *
 * The lazy node is not part of the projected `nodes` array, so it is owned by a
 * claim-scope range cleanup. The node cursor already points past the consumed
 * close marker, so no index compensation is needed.
 */
export function emitClaimTextSlotWrite(
  state: EmitState,
  slotVar: string,
  endVar: string,
  record: LoweredExpressionRecord,
  value?: string,
): void {
  const valueVar = nextName(state, 'value');
  pushParts(state, [
    `const ${valueVar} = ${state.helpers.use('displayValue')}((`,
    value ?? { record },
    '));',
  ]);
  push(state, `if (${slotVar} === null) {`);
  push(state, `  if (${valueVar} !== "") {`);
  const lazyVar = nextName(state, 'text');
  push(
    state,
    `    const ${lazyVar} = ${state.helpers.global('document')}.createTextNode(${valueVar});`,
  );
  push(state, `    ${endVar}.parentNode.insertBefore(${lazyVar}, ${endVar});`);
  push(state, `    ${state.scopeVar}.addRangeCleanup(() => ${lazyVar}.remove());`);
  push(state, `    ${slotVar} = ${lazyVar};`);
  push(state, `  }`);
  push(state, `} else if (${slotVar}.nodeValue !== ${valueVar}) {`);
  push(state, `  ${slotVar}.nodeValue = ${valueVar};`);
  push(state, `}`);
}

/**
 * Claim one pure static directory through the M07b consumer. Ordinals are the
 * generator's own literals, not a scan of the live child list.
 *
 * `activate` is `() => {}` on purpose: this path has no dynamic binding. A
 * directory that admits a dynamic slot must pass a real `activate`. Keeping
 * the empty function there would present an incomplete claim as complete.
 */
export function emitClaimedDirectory(
  state: EmitState,
  parentVar: string,
  ranges: readonly FunctionModelNode[],
): string[] {
  const directory = nextName(state, 'directory');
  const declaration = ranges.map((range) => `[${declaredStaticLiteral(range)}]`).join(', ');
  push(
    state,
    `const ${directory} = ${state.helpers.use('openStaticSiblingDirectory')}(${parentVar}, [${declaration}], ${JSON.stringify(state.directorySource)});`,
  );
  const adopted: string[] = [];
  ranges.forEach((range, ordinal) => {
    const claim = nextName(state, 'range');
    push(
      state,
      `const ${claim} = ${state.helpers.use('claimStaticSiblingRange')}(${directory}, ${ordinal}, ${state.scopeVar}, () => {});`,
      range.span,
    );
    const interior = nextName(state, 'el');
    push(state, `const ${interior} = ${claim}.interior[0];`);
    adopted.push(interior);
  });
  return adopted;
}

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
type OwnNamespace = Exclude<ElementContext, 'html' | 'restricted-html'>;

export function emitClaimOwnNamespace(
  state: EmitState,
  nodeExpr: string,
  namespace: OwnNamespace,
  where: string,
  anchor?: SpanLike,
): void {
  const uri =
    namespace === 'inherited' || namespace === 'recipe'
      ? `${namespaceCode(namespace, state.hostVar)} === 1 ? ${JSON.stringify(SVG_NAMESPACE)} : ${JSON.stringify(HTML_NAMESPACE)}`
      : JSON.stringify(namespace === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE);
  push(
    state,
    `${state.helpers.use('assertElementInNamespace')}(${nodeExpr}, ${uri}, ${JSON.stringify(where)}${originArgs(anchor, state)});`,
  );
}

export function emitClaimHtmlNamespace(
  state: EmitState,
  nodeExpr: string,
  where: string,
  anchor?: SpanLike,
  context: ElementContext = 'html',
): void {
  // The caller has already validated a foreign parent at its authored site.
  const code = namespaceCode(context, state.hostVar);
  const guard = code ? `if (!${code}) ` : '';
  push(
    state,
    `${guard}${state.helpers.use('assertElementInHtmlNamespace')}(${nodeExpr}, ${JSON.stringify(where)}${originArgs(anchor, state)});`,
  );
}

function formatStaticAttributeSeedArgs(
  state: EmitState,
  attributes: readonly FunctionModelAttribute[],
  controlledOption: boolean,
): { readonly attrsExpr: string; readonly skipExpr: string } {
  const staticAttrs = attributes.filter((attribute) => attribute.kind === 'static');
  const dynamicNames = attributes
    .filter(
      (attribute) =>
        attribute.kind === 'dynamic' &&
        !CONSUMED_ATTRIBUTE_CHANNELS.has(attribute.channel) &&
        !CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel),
    )
    .map((attribute) => attribute.name);
  if (controlledOption) dynamicNames.push('selected');
  const compact = state.claimCompact;
  let attrsExpr: string;
  if (staticAttrs.length === 0 && compact !== undefined) {
    compact.usedEmpty = true;
    attrsExpr = '__oe_empty';
  } else {
    const declared = staticAttrs
      .map((attribute) => {
        const seedValue = BOOLEAN_ATTRIBUTES.has(attribute.name.toLowerCase())
          ? ''
          : attribute.value;
        return `{ name: ${JSON.stringify(attribute.name)}, value: ${JSON.stringify(seedValue)} }`;
      })
      .join(', ');
    attrsExpr = `[${declared}]`;
  }
  let skipExpr: string;
  if (dynamicNames.length === 0 && compact !== undefined) {
    compact.usedEmpty = true;
    skipExpr = '__oe_empty';
  } else {
    skipExpr = `[${dynamicNames.map((name) => JSON.stringify(name)).join(', ')}]`;
  }
  return { attrsExpr, skipExpr };
}

// Only interactive nodes can accept appended attributes on a retained projection.
function hasListener(attributes: readonly FunctionModelAttribute[]): boolean {
  return attributes.some((attr) => attr.kind === 'dynamic' && attr.channel === 'event');
}

/**
 * Static attribute seed: emit one call into the runtime predicate. The rule
 * itself (ordered exact set, HTML case-folded names, exact values) lives in
 * `claim-invariants.ts` and is shared with the directory consumer; the
 * generator only names the declared set and the dynamic names the claim writes
 * itself. Nothing about the rule is restated here.
 */
export function emitClaimStaticAttributeSeed(
  state: EmitState,
  elementVar: string,
  attributes: readonly FunctionModelAttribute[],
  where: string,
  anchor?: SpanLike,
  /**
   * A nested custom-element (dash-tag) host carries runtime-managed attributes
   * the parent template never authored (the server light-root ownership marker,
   * the child's theme mirror and JSON prop seed). The claim routes those
   * through the host-aware runtime assertion so the ONE runtime-only attribute
   * fact decides the exemption; an intrinsic element keeps the strict rule.
   */
  nestedHost = false,
  controlledOption = false,
): void {
  const { attrsExpr, skipExpr } = formatStaticAttributeSeedArgs(
    state,
    attributes,
    controlledOption,
  );
  const listener = !nestedHost && hasListener(attributes);
  if (listener) state.usesRetainedNodes = true;
  const origin = originArgs(anchor, state) || (listener ? ', void 0' : '');
  const assertion = nestedHost
    ? 'assertNestedHostStaticAttributeSeed'
    : 'assertStaticAttributeSeed';
  push(
    state,
    `${state.helpers.use(assertion)}(${elementVar}, ${attrsExpr}, ${JSON.stringify(where)}, ${skipExpr}${origin}${listener ? `, ${MOUNT_HOST}.retained` : ''});`,
  );
}

/** HTML compares folded names. SVG DOM local names are case-sensitive. */
export function claimedLocalName(state: EmitState, element: string, namespace: string): string {
  if (namespace === '1') return `${element}.localName`;
  const html = `${state.helpers.global('String')}(${element}.localName || ${element}.tagName || "").toLowerCase()`;
  return namespace && namespace !== '2'
    ? `(${namespace} === 1 ? ${element}.localName : ${html})`
    : html;
}

export function tryEmitCompactElementClaim(
  state: EmitState,
  cursor: string,
  elementVar: string,
  tagExpr: string,
  attributes: readonly FunctionModelAttribute[],
  namespace: OwnNamespace | undefined,
  emptyChildren: boolean,
  where: string,
  anchor?: SpanLike,
  controlledOption = false,
): boolean {
  const compact = state.claimCompact;
  if (compact === undefined || (anchor !== undefined && anchor.file !== compact.file)) {
    return false;
  }
  compact.usedFile = true;
  compact.usedClaimEl = true;
  if (namespace === 'svg') compact.usedSvg = true;
  if (namespace === 'html-in-svg' || namespace === 'inherited' || namespace === 'recipe')
    compact.usedHtmlInSvg = true;
  const listener = hasListener(attributes);
  if (listener) state.usesRetainedNodes = true;
  const namespaceArg =
    namespace === undefined
      ? listener
        ? ', 0'
        : ''
      : `, ${namespaceCode(namespace, state.hostVar)}`;
  const { attrsExpr, skipExpr } = formatStaticAttributeSeedArgs(
    state,
    attributes,
    controlledOption,
  );
  const line = anchor?.line ?? 0;
  const column = anchor?.column ?? 0;
  push(
    state,
    `const ${elementVar} = __oe_claimEl(${cursor}, ${tagExpr}, ${JSON.stringify(where)}, ${attrsExpr}, ${skipExpr}, ${emptyChildren ? 1 : 0}, ${line}, ${column}${namespaceArg}${listener ? `, ${MOUNT_HOST}.retained` : ''});`,
    anchor,
  );
  return true;
}

/** Directory claims and nested hosts use their own assertions. */
export function hasMultipleClaimElements(
  component: FunctionModelComponent,
  useShared: boolean,
): boolean {
  let count = 0;
  const visit = (nodes: readonly FunctionModelNode[], context: ElementContext = 'html'): void => {
    for (const node of nodes) {
      if (count >= 2) return;
      if (node.kind === 'element') {
        if (!node.tag.includes('-')) count++;
        const current = elementContext(context, node.tag);
        if (current !== 'html' || staticChildDirectory(node) === null) {
          visit(node.children, childContext(current, node.tag));
        }
      } else if (node.kind === 'fragment') {
        visit(node.children, context);
      } else if (node.kind === 'condition') {
        visit(node.consequent, context);
        if (node.alternate !== null) visit(node.alternate, context);
      } else if (node.kind === 'list') {
        visit(node.template, context);
      }
    }
  };
  visit(component.roots);
  if (count < 2 && useShared && component.recipes.length > 0) {
    const usedIds = referencedRecipeIds(component);
    for (const recipe of component.recipes) {
      if (usedIds.has(recipe.id)) visit([recipe.target]);
    }
  }
  return count >= 2;
}

export function compactClaimPrologueLines(state: EmitState): string[] {
  const compact = state.claimCompact;
  if (compact === undefined) return [];
  const lines: string[] = [];
  if (compact.usedFile) {
    lines.push(`  const __oe_file = ${JSON.stringify(compact.file)};`);
  }
  if (compact.usedLoc) {
    lines.push('  const __oe_loc = (line, column) => ({ file: __oe_file, line, column });');
  }
  if (compact.usedEmpty) {
    lines.push('  const __oe_empty = [];');
  }
  if (compact.usedClaimEl) {
    const mismatch = state.helpers.use('leafClaimMismatch');
    const htmlCheck = `${state.helpers.use('assertElementInHtmlNamespace')}(el, where, origin);`;
    const own = compact.usedSvg || compact.usedHtmlInSvg;
    const uri = compact.usedHtmlInSvg
      ? `ns === 2 ? ${JSON.stringify(HTML_NAMESPACE)} : ${JSON.stringify(SVG_NAMESPACE)}`
      : JSON.stringify(SVG_NAMESPACE);
    const namespaceCheck = own
      ? `if (ns) ${state.helpers.use('assertElementInNamespace')}(el, ${uri}, where, origin); else ${htmlCheck}`
      : htmlCheck;
    const assertSeed = state.helpers.use('assertStaticAttributeSeed');
    lines.push(
      `  function __oe_claimEl(cursor, tag, where, attrs, skip, empty, line, column${state.usesRetainedNodes ? ', ns, retained' : own ? ', ns' : ''}) {`,
      '    const el = cursor.node;',
      `    const origin = line === 0 ? ${state.helpers.global('undefined')} : { file: __oe_file, line, column };`,
      `    if (el == null) throw ${mismatch}("missing node at " + where, origin);`,
      '    cursor.node = el.nextSibling;',
      `    if (el.nodeType !== 1 || ${claimedLocalName(state, 'el', own ? 'ns' : '')} !== tag) throw ${mismatch}("expected element '" + tag + "' at " + where, origin);`,
      `    ${namespaceCheck}`,
      `    ${assertSeed}(el, attrs, where, skip, origin${state.usesRetainedNodes ? ', retained' : ''});`,
      `    if (empty && el.firstChild !== null) throw ${mismatch}("extra node at " + where, origin);`,
      '    return el;',
      '  }',
    );
  }
  return lines;
}
