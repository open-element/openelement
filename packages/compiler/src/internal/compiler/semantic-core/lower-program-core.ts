/**
 * The server-component lowering class: ONE state machine whose passes are the
 * method tables in the sibling `lower-program-*` modules.
 *
 * Split out of `lower-program.ts` (Alpha18 bigpass-l2); every body below is the
 * original file's text moved verbatim. This module owns the lowering state and
 * the small tree/part primitives every pass shares, plus `lowerRoot` (the
 * public entry the server-component compiler calls). The sibling tables are
 * installed on this class's prototype after the class declaration: the lowering
 * passes recurse into each other across module boundaries, so a
 * receiver-typed table keeps every method body byte-identical and the import
 * graph a DAG. Installation fails loudly on a duplicate method name.
 */

import ts from 'typescript';
import { CompiledElementError } from './compiler-diagnostics.ts';
import { diagnosticAt } from './diagnostics/index.ts';
import { unwrapExpression, type CompiledField } from './analyze-module.ts';
import type {
  ProgramLocation,
  ProgramPart,
  ProgramTreeNode,
  PropertyValueType,
} from '@openelement/protocol/part-program';
import {
  promiseSinkRefusal,
  type ProgramPartInput,
  type ServerComponentBindings,
} from './lower-program-support.ts';
import { awaitMethods } from './lower-program-await.ts';
import type { AwaitMethods } from './lower-program-await.ts';
import { elementMethods } from './lower-program-element.ts';
import type { ElementMethods } from './lower-program-element.ts';
import { componentMethods } from './lower-program-component.ts';
import type { ComponentMethods } from './lower-program-component.ts';
import { expressionMethods } from './lower-program-expression.ts';
import type { ExpressionMethods } from './lower-program-expression.ts';
import { listMethods } from './lower-program-list.ts';
import type { ListMethods } from './lower-program-list.ts';

export class Lowering {
  // ── pass method tables (implementations installed on the prototype below) ──
  //
  // Each pass module owns its methods as a receiver-typed table; these
  // declarations give the class the merged method vocabulary WITHOUT a second
  // hand-written signature: every entry is the owning table's own type.
  declare serverAwaitExpression: AwaitMethods['serverAwaitExpression'];
  declare serverAwaitOperand: AwaitMethods['serverAwaitOperand'];
  declare serverAwaitArgument: AwaitMethods['serverAwaitArgument'];
  declare lowerElement: ElementMethods['lowerElement'];
  declare lowerChildren: ElementMethods['lowerChildren'];
  declare lowerDynamicAttribute: ElementMethods['lowerDynamicAttribute'];
  declare lowerComponentElement: ComponentMethods['lowerComponentElement'];
  declare lowerConditionalClass: ComponentMethods['lowerConditionalClass'];
  declare refusedAwaitChildPosition: ExpressionMethods['refusedAwaitChildPosition'];
  declare lowerExpressionChild: ExpressionMethods['lowerExpressionChild'];
  declare parseCondition: ExpressionMethods['parseCondition'];
  declare lowerStaticBranch: ExpressionMethods['lowerStaticBranch'];
  declare lowerEach: ListMethods['lowerEach'];
  declare lowerItemElement: ListMethods['lowerItemElement'];

  readonly parts: ProgramPart[] = [];
  readonly fieldNames: Set<string>;
  readonly fieldTypes: Map<string, PropertyValueType>;
  /** Inline conditional class expressions indexed by their synthetic Part signal. */
  readonly synthesizedFields: Array<{ name: string; computed: { body: ts.Expression } }> = [];
  /**
   * The component's statically admitted class tokens (alpha15 S lane): every
   * whitespace-separated token of every compile-time `class` value the
   * lowering admits — static literals, primitive-literal attributes, both
   * branches of an admitted conditional class, and `each` item-template
   * literals. The compiler collects them as OPAQUE STRINGS: it never
   * interprets Tailwind's class grammar, and the build layer hands the list
   * to the official Tailwind compiler as explicit candidates.
   */
  readonly classCandidates: Set<string> = new Set<string>();
  /**
   * Server mode side tables (alpha15 server lane): the nested server function
   * component calls (element id → the recorded call shape, props entries as
   * verbatim value texts) and the custom-element hosts the build admitted as
   * compiled components (`__ssr`). The tree stays Part Program vocabulary —
   * the code generator consumes these alongside it.
   */
  readonly componentCalls: Map<
    string,
    {
      component: string;
      propsEntries: Array<[name: string | null, expression: string]>;
      rawChildrenError?: string;
      children: ProgramTreeNode[];
    }
  > = new Map();
  readonly ssrCalls: Set<string> = new Set<string>();
  /**
   * Server-lane escaped local and await text slots (element id → the expression the constructor
   * emitter splices in place of a tag). Every emitted value is wrapped in `__t` and crosses the same text boundary.
   */
  readonly serverExpressionSlots: Map<string, string> = new Map<string, string>();
  readonly serverAttributeReads: Map<number, string> = new Map<number, string>();
  readonly server: ServerComponentBindings;
  readonly plainFieldNames: Set<string>;
  readonly sf: ts.SourceFile;
  elementSerial = 0;
  conditionalClassSerial = 0;

  constructor(sf: ts.SourceFile, fields: CompiledField[], server: ServerComponentBindings) {
    this.sf = sf;
    this.fieldNames = new Set(fields.map((field) => field.name));
    this.fieldTypes = new Map(fields.map((field) => [field.name, field.type]));
    this.plainFieldNames = new Set(this.fieldNames);
    this.server = server;
  }

  fail(node: ts.Node, code: string, message: string): never {
    throw new CompiledElementError([diagnosticAt(this.sf, node, code, message)]);
  }

  /**
   * Record one compile-time class value's whitespace-separated tokens as
   * Tailwind candidates (alpha15 S lane). The values are provably finite at
   * compile time — the compiler's grammar admits no other shape — so the
   * tokens are FACTS, not guesses: no runtime class interpolation ever
   * contributes, and the compiler attaches no Tailwind semantics to them.
   */
  collectClassCandidates(value: string): void {
    for (const token of value.split(/\s+/)) {
      if (token !== '') this.classCandidates.add(token);
    }
  }

  nextElementId(): string {
    return `e${this.elementSerial++}`;
  }

  addElement(
    id: string,
    tag: string,
    attrs: Array<[string, string]>,
    children: ProgramTreeNode[],
    iattrs?: Array<[string, string]>,
  ): ProgramTreeNode {
    return {
      k: 'el',
      id,
      tag,
      attrs,
      ...(iattrs && iattrs.length > 0 ? { iattrs } : {}),
      children,
    };
  }

  addPart(part: ProgramPartInput, path: number[], targetNode?: string): number {
    const index = this.parts.length;
    const isAnchor = part.k === 'text' || part.k === 'when' || part.k === 'each';
    const location: ProgramLocation = {
      id: `p${index}`,
      kind: isAnchor ? 'anchor' : 'sink',
      path: [...path],
      ...(targetNode ? { node: targetNode } : {}),
    };
    this.parts.push({ ...part, index, location } as ProgramPart);
    return index;
  }

  /** True when the generated server call must be awaited (async child). */
  isServerAsyncComponent(name: string): boolean {
    return this.server.asyncComponents.has(name);
  }

  expressionContainsAwait(node: ts.Node): boolean {
    if (ts.isAwaitExpression(node)) return true;
    return ts.forEachChild(node, (child) => this.expressionContainsAwait(child)) === true;
  }

  fieldAccess(expr: ts.Expression): string | null {
    const value = unwrapExpression(expr);
    if (
      ts.isPropertyAccessExpression(value) &&
      ts.isIdentifier(value.expression) &&
      value.expression.text === this.server.parameter &&
      this.fieldNames.has(value.name.text)
    ) {
      return value.name.text;
    }
    return null;
  }

  /**
   * The M14-2 "a Promise is not a normal child" guard: a props field annotated
   * `Promise<...>` read at a text or attribute sink. The check is on the READ,
   * never on the declaration — `{await props.<field>}` is the sanctioned
   * spelling and splices through {@link serverAwaitExpression}, which never
   * reaches this guard.
   */
  refusePromiseField(expr: ts.Expression, node: ts.Node, position: 'child' | 'attribute'): void {
    const server = this.server;
    if (server.promiseFields.size === 0) return;
    const value = unwrapExpression(expr);
    if (
      !ts.isPropertyAccessExpression(value) ||
      !ts.isIdentifier(value.expression) ||
      value.expression.text !== server.parameter ||
      !server.promiseFields.has(value.name.text)
    ) {
      return;
    }
    const read = `${server.parameter}.${value.name.text}`;
    this.fail(node, 'OEC9032', promiseSinkRefusal(read, position));
  }

  lowerRoot(expr: ts.Expression): ProgramTreeNode {
    const root = unwrapExpression(expr);
    if (ts.isJsxElement(root)) {
      return this.lowerElement(
        root.openingElement.tagName,
        root.openingElement.attributes,
        [...root.children],
        [0],
        root,
      );
    }
    if (ts.isJsxSelfClosingElement(root)) {
      return this.lowerElement(root.tagName, root.attributes, [], [0], root);
    }
    return this.fail(root, 'OEC9007', 'render() must return a single JSX element');
  }

  normalizeAttributeName(name: string): string {
    return name === 'className' ? 'class' : name;
  }
}

/**
 * Install one pass's method table on the shared lowering prototype.
 *
 * A collision is a programming error (one pass shadowing another) and fails
 * loudly at module evaluation instead of silently choosing a winner. The
 * property descriptor matches a class method's: non-enumerable, writable,
 * configurable.
 */
function installMethods(target: object, table: object): void {
  for (const [name, method] of Object.entries(table)) {
    if (Object.prototype.hasOwnProperty.call(target, name)) {
      throw new Error(`lower-program: duplicate lowering method '${name}' (two passes define it)`);
    }
    Object.defineProperty(target, name, {
      value: method,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
}

installMethods(Lowering.prototype, awaitMethods);
installMethods(Lowering.prototype, elementMethods);
installMethods(Lowering.prototype, componentMethods);
installMethods(Lowering.prototype, expressionMethods);
installMethods(Lowering.prototype, listMethods);
