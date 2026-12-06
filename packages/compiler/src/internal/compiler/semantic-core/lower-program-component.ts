/**
 * The lowering component pass: nested/cross-module server-component references and inline conditional classes.
 *
 * Split out of `lower-program.ts` (Alpha18 bigpass-l2); every body below is the
 * original lowering class's method text moved verbatim. The methods live in a
 * receiver-typed table that `lower-program-core.ts` installs on the ONE
 * `Lowering` prototype: the server-component lowering walks the JSX tree
 * recursively (element → children → expression child → branch/list → element),
 * so a table keeps the bodies byte-identical while every module stays a DAG
 * leaf that imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { quoteGeneratedJavaScriptValue as quote } from './codegen-literals.ts';
import { conditionalClassReadsProp, literalValue, unwrapExpression } from './analyze-module.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import { diagnosticAt } from './diagnostics/index.ts';
import { serverAwaitRefusal, serverLocalRoot } from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

export const componentMethods = {
  /**
   * Server function components: one uppercase JSX tag — a nested server
   * function component reference. The call composes by DIRECT function call
   * to the imported binding: attribute values cross as raw props (literals
   * or `props.<field>` reads — the callee's own compiled body escapes at its
   * sinks), and JSX children compose the `children` prop through the same
   * children walk every other element takes.
   */
  lowerComponentElement(
    this: Lowering,
    tagNameNode: ts.JsxTagNameExpression,
    attributes: ts.JsxAttributes,
    children: ts.JsxChild[],
    path: number[],
  ): ProgramTreeNode {
    const name = tagNameNode.getText(this.sf);
    const local = this.server.projectComponent?.(tagNameNode) ?? this.server.components.get(name);
    if (local === undefined) {
      this.fail(
        tagNameNode,
        'OEC9032',
        `<${name}> is not a server function component — import it from the module that exports ` +
          'it (a server function component composes only by direct call to another server ' +
          'function component; @element components compose by tag name)',
      );
    }
    if (this.server.asyncComponents.has(local) && this.server.asyncFunction !== true) {
      this.fail(
        tagNameNode,
        'OEC9032',
        `<${name}> is an async server function component — a synchronous parent cannot call it, ` +
          'because HTML is built only after the child settles. Mark the parent async.',
      );
    }
    const elementId = this.nextElementId();
    const propsEntries: Array<[name: string | null, expression: string]> = [];
    for (const prop of attributes.properties) {
      if (ts.isJsxSpreadAttribute(prop)) {
        const operand = unwrapExpression(prop.expression);
        const fromProps =
          (ts.isIdentifier(operand) && operand.text === this.server.parameter) ||
          this.fieldAccess(operand) !== null;
        if (!fromProps && serverLocalRoot(operand, this.server.localBindings) === null) {
          this.fail(
            prop,
            'OEC9011',
            'a server component spread needs a scoped props or const record read',
          );
        }
        propsEntries.push([null, operand.getText(this.sf)]);
        continue;
      }
      if (!ts.isIdentifier(prop.name)) {
        this.fail(prop, 'OEC9032', 'component prop names must be plain identifiers');
      }
      const propName = prop.name.text;
      if (/^on[A-Z]/.test(propName)) {
        this.fail(
          prop,
          'OEC9031',
          `event handlers are a client-only construct — a server function component renders ` +
            `static HTML and may not carry ${propName}; interactivity belongs to an @element ` +
            'island (a compiled component), not to server markup',
        );
      }
      const initializer = prop.initializer;
      if (initializer === undefined) {
        propsEntries.push([propName, 'true']);
        continue;
      }
      if (ts.isStringLiteral(initializer)) {
        propsEntries.push([propName, quote(initializer.text)]);
        continue;
      }
      if (!ts.isJsxExpression(initializer) || !initializer.expression) {
        this.fail(
          prop,
          'OEC9032',
          `component prop "${propName}" must be a literal or a props.<field> read`,
        );
      }
      const expr = unwrapExpression(initializer.expression!);
      const field = this.fieldAccess(expr);
      if (field !== null) {
        propsEntries.push([propName, `${this.server.parameter}.${field}`]);
        continue;
      }
      if (ts.isAwaitExpression(expr)) {
        propsEntries.push([propName, this.serverAwaitExpression(expr)]);
        continue;
      }
      if (this.expressionContainsAwait(expr)) {
        this.fail(prop, 'OEC9032', serverAwaitRefusal('componentProp'));
      }
      const literal = literalValue(expr, this.sf);
      if (literal === undefined) {
        this.fail(
          prop,
          'OEC9032',
          `component prop "${propName}" must be a literal or a props.<field> read — arbitrary ` +
            'expressions are outside the server function grammar',
        );
      }
      propsEntries.push([propName, quote(literal)]);
    }
    const childNodes = this.lowerChildren(children, false, path);
    const call = { component: local!, propsEntries, children: childNodes };
    if (childNodes.length === 0 && propsEntries.some(([propName]) => propName === null)) {
      const rawChildren = diagnosticAt(
        this.sf,
        tagNameNode,
        'OEIR_LEAF_UNSUPPORTED_CHILDREN',
        `'<${name}>' requires authored JSX children`,
      );
      const { file, line, character, code, message } = rawChildren;
      this.componentCalls.set(elementId, {
        ...call,
        rawChildrenError: `${file}:${line}:${character} - ${code}: ${message}`,
      });
    } else {
      this.componentCalls.set(elementId, call);
    }
    // The tree node is a placeholder: the code generator emits the recorded
    // call, never a tag.
    return this.addElement(elementId, local!, [], []);
  },

  /** Lower a conditional class with literal branches and a declared props read. */
  lowerConditionalClass(
    this: Lowering,
    expr: ts.ConditionalExpression,
    path: number[],
    sourceNode: ts.Node,
    elementId: string,
  ): void {
    for (const branch of [expr.whenTrue, expr.whenFalse]) {
      const value = unwrapExpression(branch);
      if (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) {
        this.fail(
          sourceNode,
          'OEC9011',
          "conditional class branches must be string literals: class={this.<cond> ? 'a' : 'b'}",
        );
      }
      // Both branches are compile-time literals: the compiler's own grammar
      // makes the candidate set provably finite, so both ride the Tailwind
      // candidates (alpha15 S lane) exactly like a static class attribute.
      this.collectClassCandidates(value.text);
    }
    if (
      !conditionalClassReadsProp(
        expr,
        this.plainFieldNames,
        this.server.parameter,
        this.fail.bind(this),
      )
    ) {
      this.fail(
        sourceNode,
        'OEC9011',
        `conditional class conditions must read at least one ${this.server.parameter}.<property>`,
      );
    }
    let name = `__compiledClass${this.conditionalClassSerial++}`;
    while (this.fieldNames.has(name)) name = `_${name}`;
    this.fieldNames.add(name);
    this.synthesizedFields.push({ name, computed: { body: expr } });
    this.addPart({ k: 'class', signal: name, path }, path, elementId);
  },
};

export type ComponentMethods = typeof componentMethods;
