/**
 * The function frontend JSX TREE walk: branch values, node dispatch, children
 * and intrinsic elements.
 *
 * Split out of `function-frontend-nodes.ts` (Alpha19 file-size lane); every
 * body below is the original builder's method text moved verbatim. The methods
 * live in a receiver-typed method table that `function-frontend-nodes.ts`
 * merges into the ONE `nodeMethods` table `function-frontend-builder.ts`
 * installs on the builder prototype: the frontend is a single state machine
 * whose passes call each other in both directions, so a table keeps the bodies
 * byte-identical while every module stays a DAG leaf that imports only the
 * type of the shared receiver.
 */

import { paragraphNestingError } from './module-analysis.ts';
import { intrinsicTagToken } from './svg-names.ts';
import ts from 'typescript';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { VOID_TAGS } from '@openelement/protocol/void-tags';
import { buildJsxAttributes } from './jsx-attributes.ts';
import { isComponentTag } from './attribute-classification.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import type {
  FunctionModelAttribute,
  FunctionModelElement,
  FunctionModelNode,
} from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

/**
 * A void element has no content model. Whitespace-only JSX text and an empty
 * JSX expression slot are formatting and emit no child; any real child is a
 * source diagnostic rather than a child the mount appends and the SSR producer
 * silently drops.
 */
function hasMeaningfulVoidChild(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() !== '';
  if (ts.isJsxExpression(child)) return child.expression !== undefined;
  return true;
}

function producesRows(node: FunctionModelNode): boolean {
  switch (node.kind) {
    case 'element':
      return node.tag === 'tr';
    case 'fragment':
      return node.children.length > 0 && node.children.every(producesRows);
    case 'list':
      return node.template.every(producesRows);
    case 'condition':
      return node.consequent.every(producesRows) && (node.alternate?.every(producesRows) ?? true);
    default:
      return false;
  }
}

// Normalize before emission so SSR, mount and claim share the browser's row
// group, including the anchors of an initially empty keyed list.
function tableChildren(children: readonly FunctionModelNode[]): FunctionModelNode[] {
  const result: FunctionModelNode[] = [];
  let rows: FunctionModelNode[] | undefined;
  for (const child of children) {
    if (producesRows(child)) {
      if (!rows) {
        rows = [];
        result.push({
          kind: 'element',
          tag: 'tbody',
          attributes: [],
          children: rows,
          span: child.span,
        });
      }
      rows.push(child);
    } else if (rows && child.kind === 'text' && !child.value.trim()) {
      rows.push(child);
    } else {
      rows = undefined;
      result.push(child);
    }
  }
  return result;
}

export const nodeTreeMethods = {
  // ── JSX / node tree ────────────────────────────────────────────────────

  buildBranch(this: FunctionFrontendBuilder, node: ts.Node): readonly FunctionModelNode[] {
    const value = unwrap(node);
    if (
      value.kind === ts.SyntaxKind.NullKeyword ||
      value.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isIdentifier(value) && value.text === 'undefined')
    ) {
      return [];
    }
    const built = this.buildNode(value);
    if (built === null) {
      // Fail closed: a branch value that is neither JSX nor nullish must not be
      // silently dropped (the class frontend's OEC9012 branch boundary analogue).
      this.fail(value, CODES.form, 'a conditional branch must be JSX or null');
      return [];
    }
    return [built];
  },

  buildNode(this: FunctionFrontendBuilder, node: ts.Node): FunctionModelNode | null {
    const value = unwrap(node);
    if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value)) {
      const opening = ts.isJsxElement(value) ? value.openingElement : value;
      if (ts.isPropertyAccessExpression(opening.tagName)) {
        this.fail(opening.tagName, CODES.form, 'a JSX component tag must be a plain identifier');
        return null;
      }
      const tag = intrinsicTagToken(opening.tagName.getText(this.sourceFile));
      if (!isComponentTag(tag)) return this.buildElement(value, opening, tag);
      if (ts.isIdentifier(opening.tagName)) {
        const binding = this.resolved.resolveIdentifier(opening.tagName);
        const registry =
          binding === undefined
            ? undefined
            : this.registries.choices.get(binding.declarationSpan.start);
        if (registry !== undefined) {
          const test = this.expression(opening.tagName, this.currentEntryMode());
          const ref = this.buildComponentRef(value, opening, registry.targets[0]!, false);
          if (test === null || ref === null) return null;
          let branch: FunctionModelNode | null = null;
          for (let arm = registry.targets.length - 1; arm >= 0; arm -= 1) {
            branch = {
              kind: 'condition',
              test,
              componentCase: arm,
              consequent: [{ ...ref, name: registry.targets[arm]! }],
              alternate: branch === null ? null : [branch],
              span: ref.span,
            };
          }
          return branch;
        }
        const choice =
          binding === undefined
            ? undefined
            : this.componentChoices.get(binding.declarationSpan.start);
        if (choice !== undefined) {
          const test = this.expression(opening.tagName, this.currentEntryMode());
          const ref = this.buildComponentRef(value, opening, choice.whenTrue, false);
          if (test === null || ref === null) return null;
          return {
            kind: 'condition',
            test,
            consequent: [ref],
            alternate: [{ ...ref, name: choice.whenFalse }],
            span: ref.span,
          };
        }
      }
      return this.buildComponentRef(value, opening, tag);
    }
    if (ts.isJsxFragment(value)) {
      return {
        kind: 'fragment',
        children: this.buildChildren(value.children),
        span: spanOf(this.sourceFile, value),
      };
    }
    return null;
  },

  buildChildren(
    this: FunctionFrontendBuilder,
    children: ts.NodeArray<ts.JsxChild>,
  ): readonly FunctionModelNode[] {
    const nodes: FunctionModelNode[] = [];
    for (const child of children) {
      if (ts.isJsxText(child)) {
        const text = child.text.replace(/\s+/g, ' ');
        // The JSX text rule: a whitespace-only run that CONTAINS a newline is
        // formatting and collapses away; a newline-free one (`{i} {v}` on one
        // line) is authored content and keeps its own text node.
        if (text.trim() === '' && /[\r\n]/.test(child.text)) continue;
        nodes.push({ kind: 'text', value: text, span: spanOf(this.sourceFile, child) });
        continue;
      }
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
        // Direct nested JSX children are model nodes (not expressions): build
        // them through the same node path so they are never silently dropped.
        const nested = this.buildNode(child);
        if (nested !== null) nodes.push(nested);
        continue;
      }
      if (!ts.isJsxExpression(child) || child.expression === undefined) continue;
      const built = this.buildSlot(child.expression);
      if (built !== null) nodes.push(built);
    }
    return nodes;
  },

  buildElement(
    this: FunctionFrontendBuilder,
    node: ts.JsxElement | ts.JsxSelfClosingElement,
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    tag: string,
  ): FunctionModelElement | null {
    const nestingError = paragraphNestingError(opening.tagName);
    if (nestingError) {
      this.fail(opening.tagName, 'OEC9013', nestingError);
      return null;
    }
    const tagReason = forbiddenSinkReason('tag', tag);
    if (tagReason !== null) {
      this.fail(opening.tagName, 'OEC9010', `tag <${tag}> is a ${tagReason}`);
      return null;
    }
    // The HTML parser treats a void element as childless. Refuse authored
    // children here, at the source, instead of letting mount append nodes the
    // SSR producer would have to drop.
    const voidChild = ts.isJsxElement(node)
      ? node.children.find(hasMeaningfulVoidChild)
      : undefined;
    if (VOID_TAGS.has(tag) && voidChild !== undefined) {
      this.fail(voidChild, 'OEC9013', `void element <${tag}> may not have children`);
      return null;
    }
    const attributes = this.buildAttributes(opening.attributes, tag, true);
    // A void element reaches here only with formatting children — the guard
    // above refused every real one — and `buildChildren` now materialises a
    // newline-free whitespace run as a text node. Build no children at all so a
    // void element stays childless instead of growing a node mount appends and
    // the SSR producer drops.
    const children =
      ts.isJsxElement(node) && !VOID_TAGS.has(tag) ? this.buildChildren(node.children) : [];
    return {
      kind: 'element',
      tag,
      attributes,
      children: tag === 'table' ? tableChildren(children) : children,
      span: spanOf(this.sourceFile, node),
    };
  },

  buildAttributes(
    this: FunctionFrontendBuilder,
    attributes: ts.JsxAttributes,
    tag: string,
    intrinsic: boolean,
  ): readonly FunctionModelAttribute[] {
    // The attribute grammar (literal/dynamic channels, the class one-value rule,
    // and the A18-06 / #1820 spreads with a statically determinable key set)
    // lives in `jsx-attributes.ts`; this port hands it the frontend services.
    return buildJsxAttributes(
      {
        sourceFile: this.sourceFile,
        resolved: this.resolved,
        componentNode: this.currentComponentNode,
        resolveTypeModule: this.resolveTypeModule,
        entryMode: this.currentEntryMode(),
        expression: (node, mode, event) => this.expression(node, mode, { event }),
        fail: (node, code, message) => this.fail(node, code, message),
      },
      attributes,
      tag,
      intrinsic,
    );
  },
};
