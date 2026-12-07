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
import {
  type EmitState,
  nextName,
  pushParts,
  push,
  type SpanLike,
  originArgs,
  SVG_NAMESPACE,
  HTML_NAMESPACE,
  CONSUMED_ATTRIBUTE_CHANNELS,
  CLIENT_ONLY_ATTRIBUTE_CHANNELS,
} from './emission.ts';
import {
  declaredStaticLiteral,
  directoryParentAllowed,
  referencedRecipeIds,
  staticElementDirectory,
} from './structure.ts';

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
  pushParts(state, [`const ${valueVar} = displayValue((`, value ?? { record }, '));']);
  push(state, `if (${slotVar} === null) {`);
  push(state, `  if (${valueVar} !== "") {`);
  const lazyVar = nextName(state, 'text');
  push(state, `    const ${lazyVar} = document.createTextNode(${valueVar});`);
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

/**
 * M07a claim parent, its element ancestors, and one claimed element must be
 * in the HTML namespace. Text and comment ancestors are not element checks.
 * A failure here is before any claim write.
 */
/**
 * The own-element namespace assertion for a claimed SVG subtree (or an HTML
 * element inside an SVG `foreignObject`). Kept beside the HTML ancestor walk so
 * the two claim namespace rules read together.
 */
export function emitClaimElementNamespace(
  state: EmitState,
  nodeExpr: string,
  namespace: 'html' | 'svg',
  where: string,
  anchor?: SpanLike,
): void {
  push(
    state,
    `${state.helpers.use('assertElementInNamespace')}(${nodeExpr}, ${JSON.stringify(
      namespace === 'svg' ? SVG_NAMESPACE : HTML_NAMESPACE,
    )}, ${JSON.stringify(where)}${originArgs(anchor, state)});`,
  );
}

export function emitClaimHtmlNamespace(
  state: EmitState,
  nodeExpr: string,
  where: string,
  anchor?: SpanLike,
): void {
  push(
    state,
    `${state.helpers.use('assertElementInHtmlNamespace')}(${nodeExpr}, ${JSON.stringify(where)}${originArgs(anchor, state)});`,
  );
}

function formatStaticAttributeSeedArgs(
  state: EmitState,
  attributes: readonly FunctionModelAttribute[],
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

/**
 * Static attribute seed: the live attributes, with dynamic slot names removed,
 * must equal the declared static attributes in value and order. Names are
 * compared after HTML ASCII case folding: the claim path requires the HTML
 * namespace and the DOM exposes HTML attribute names lowercased, so both the
 * live and the declared names are folded before the name comparison. On a
 * fully static element the skip set is empty, which is the directory rule.
 * Dynamic slot values are claim writes after this check, not part of the seed.
 */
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
): void {
  const { attrsExpr, skipExpr } = formatStaticAttributeSeedArgs(state, attributes);
  const assertion = nestedHost
    ? 'assertNestedHostStaticAttributeSeed'
    : 'assertStaticAttributeSeed';
  push(
    state,
    `${state.helpers.use(assertion)}(${elementVar}, ${attrsExpr}, ${JSON.stringify(where)}, ${skipExpr}${originArgs(anchor, state)});`,
  );
}

export function tryEmitCompactHtmlElementClaim(
  state: EmitState,
  cursor: string,
  elementVar: string,
  tag: string,
  attributes: readonly FunctionModelAttribute[],
  emptyChildren: boolean,
  where: string,
  anchor?: SpanLike,
): boolean {
  const compact = state.claimCompact;
  if (
    compact === undefined ||
    !compact.enableClaimEl ||
    (anchor !== undefined && anchor.file !== compact.file)
  ) {
    return false;
  }
  compact.usedFile = true;
  compact.usedClaimEl = true;
  const { attrsExpr, skipExpr } = formatStaticAttributeSeedArgs(state, attributes);
  const line = anchor?.line ?? 0;
  const column = anchor?.column ?? 0;
  push(
    state,
    `const ${elementVar} = __oe_claimEl(${cursor}, ${JSON.stringify(tag)}, ${JSON.stringify(where)}, ${attrsExpr}, ${skipExpr}, ${emptyChildren ? 1 : 0}, ${line}, ${column});`,
    anchor,
  );
  return true;
}

export function countClaimFootprint(
  component: FunctionModelComponent,
  useShared: boolean,
  usesDirectoryFastPath: boolean,
): { readonly htmlElements: number; readonly originCount: number } {
  if (usesDirectoryFastPath) return { htmlElements: 0, originCount: 0 };
  let htmlElements = 0;
  let originCount = 2;
  const visit = (nodes: readonly FunctionModelNode[], namespace: 'html' | 'svg'): void => {
    for (const node of nodes) {
      if (node.kind === 'element') {
        const elementNs = node.tag === 'svg' ? 'svg' : namespace;
        const isHtml = !node.tag.includes('-') && elementNs === 'html' && namespace === 'html';
        if (isHtml) {
          htmlElements += 1;
        } else {
          originCount += 4;
        }
        const usesChildDir =
          directoryParentAllowed(node.tag) && staticElementDirectory(node.children) !== null;
        if (!usesChildDir) {
          if (!isHtml || node.children.length > 0) originCount += 1;
          visit(node.children, elementNs);
        }
      } else if (node.kind === 'dynamic-text') {
        originCount += 4;
      } else if (node.kind === 'text') {
        originCount += 2;
      } else if (node.kind === 'fragment') {
        visit(node.children, namespace);
      } else if (node.kind === 'condition') {
        originCount += 2;
        visit(node.consequent, namespace);
        if (node.alternate !== null) visit(node.alternate, namespace);
      } else if (node.kind === 'list') {
        originCount += 3;
        visit(node.template, namespace);
      }
    }
  };
  visit(component.roots, 'html');
  if (useShared && component.recipes.length > 0) {
    const usedIds = referencedRecipeIds(component);
    for (const recipe of component.recipes) {
      if (usedIds.has(recipe.id)) visit([recipe.target], 'html');
    }
  }
  return { htmlElements, originCount };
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
    const assertNs = state.helpers.use('assertElementInHtmlNamespace');
    const assertSeed = state.helpers.use('assertStaticAttributeSeed');
    lines.push(
      '  function __oe_claimEl(cursor, tag, where, attrs, skip, empty, line, column) {',
      '    const el = cursor.node;',
      '    const origin = line === 0 ? undefined : { file: __oe_file, line, column };',
      `    if (el == null) throw ${mismatch}("missing node at " + where, origin);`,
      '    cursor.node = el.nextSibling;',
      `    if (el.nodeType !== 1 || String(el.localName || el.tagName || "").toLowerCase() !== tag) throw ${mismatch}("expected element '" + tag + "' at " + where, origin);`,
      `    ${assertNs}(el, where, origin);`,
      `    ${assertSeed}(el, attrs, where, skip, origin);`,
      `    if (empty && el.firstChild !== null) throw ${mismatch}("extra node at " + where, origin);`,
      '    return el;',
      '  }',
    );
  }
  return lines;
}
