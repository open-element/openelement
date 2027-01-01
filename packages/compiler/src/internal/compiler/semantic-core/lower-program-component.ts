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
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { quoteGeneratedJavaScriptValue as quote } from './codegen-literals.ts';
import { CompiledElementError } from './compiler-diagnostics.ts';
import {
  checkSerializablePropExpression,
  COMPONENT_JSX_DIAGNOSTIC,
  ISLAND_HYDRATE_ATTRIBUTE,
  parseHydrateAttribute,
  type ComponentCallSiteFact,
  type ComponentCallSitePropFact,
} from './component-jsx.ts';
import type { LiveComponentBinding } from './lower-program-support.ts';
import {
  conditionalClassReadsProp,
  isSafeAttributeName,
  literalValue,
  unsafeAttributeNameRefusal,
  unwrapServerExpression,
} from './analyze-module.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import { diagnosticAt, locatedDiagnostic } from './diagnostics/index.ts';
import {
  pureServerExpressionAnchor,
  serverAwaitRefusal,
  serverEventHandlerRefusal,
  serverLocalRoot,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

export const componentMethods = {
  /**
   * ADR-0207 §4/§5 — lower an imported live component call site to its
   * deterministic custom-element host tag, validate tiered props and forward
   * call-site `hydrate` overrides without leaking the reserved prop.
   */
  lowerLiveComponentElement(
    this: Lowering,
    tagNameNode: ts.JsxTagNameExpression,
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    children: readonly ts.JsxChild[],
    path: number[],
    live: LiveComponentBinding,
  ): ProgramTreeNode {
    const sourceFile = this.sf;
    const file = sourceFile.fileName;
    const componentName = ts.isIdentifier(tagNameNode)
      ? tagNameNode.text
      : tagNameNode.getText(sourceFile);
    const tag = live.tag;
    const elementId = this.nextElementId();
    const attrs: Array<[string, string]> = [];
    const attributeNames = new Set<string>();
    const props: ComponentCallSitePropFact[] = [];
    const parameters = new Set([this.server.parameter]);
    let hydrate: string | undefined;
    let hydrateExplicit = false;
    let hydrateSlotPresent = false;
    const attributes = opening.attributes;
    const failLocated = (node: ts.Node, code: string, reason: string, fix: string): never => {
      throw new CompiledElementError([
        locatedDiagnostic(sourceFile, file, node, code, reason, fix),
      ]);
    };
    for (const prop of attributes.properties) {
      if (ts.isJsxSpreadAttribute(prop)) {
        const result = checkSerializablePropExpression(prop.expression, {
          sourceFile,
          parameters,
        });
        if (!result.serializable) {
          failLocated(
            prop,
            COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
            `spread prop ${prop.expression.getText(sourceFile)} on <${componentName}> is not statically serializable across the server → live island boundary: ${result.reason ?? 'unproven value'}`,
            'pass explicit primitives or plain JSON objects/arrays; callbacks/collections/Signals only cross a live-to-live parent boundary',
          );
        }
        failLocated(
          prop,
          'OEC9011',
          'spread attributes on a live component call site are not supported by the server component grammar',
          'write each prop explicitly on the live component call site',
        );
        continue;
      }
      if (!ts.isJsxAttribute(prop)) continue;
      const name = this.normalizeAttributeName(prop.name.getText(sourceFile));
      if (/^on[A-Z]/.test(name)) {
        const init = prop.initializer;
        if (init !== undefined && ts.isJsxExpression(init) && init.expression !== undefined) {
          const expr = unwrapServerExpression(init.expression);
          const result = checkSerializablePropExpression(expr, { sourceFile, parameters });
          if (!result.serializable) {
            return failLocated(
              prop,
              COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
              `prop "${name}" on <${componentName}> is not statically serializable across the server page/static parent → live island boundary: ${result.reason ?? 'non-serializable expression'}`,
              'pass only primitives or plain JSON objects/arrays across the server → island boundary; callbacks belong inside a live component composing a live child in-memory',
            );
          }
        }
        return failLocated(
          prop,
          'OEC9031',
          serverEventHandlerRefusal(name),
          'remove the event handler from the server component call site or move it into a live component',
        );
      }
      if (name === 'innerHTML') {
        return failLocated(
          prop,
          'OEC9011',
          'attribute name "innerHTML" is unsafe as a static attribute — innerHTML opens only ' +
            'through the trusted-HTML sink: bind an Object-typed trustedHtml(...) property and ' +
            'carry the literal trustedHtml marker',
          'remove innerHTML from the server component call site',
        );
      }
      if (!isSafeAttributeName(name)) {
        return failLocated(
          prop,
          'OEC9011',
          unsafeAttributeNameRefusal(name),
          'rename the attribute or remove it from the call site',
        );
      }
      const propSinkReason = forbiddenSinkReason('prop', name);
      if (propSinkReason !== null) {
        return failLocated(
          prop,
          'OEC9011',
          `property sink name "${name}" is unsafe — prototype-pollution primitives are on the ` +
            'shared deny list on every boundary; rename the attribute',
          'rename the prop to a domain-specific name',
        );
      }
      if (name === 'hydrate') {
        const read = parseHydrateAttribute(sourceFile, prop);
        if (read.kind !== 'valid') {
          failLocated(
            prop,
            COMPONENT_JSX_DIAGNOSTIC.HYDRATE_INVALID,
            `the call-site hydrate prop on <${componentName}> must be one of "load", "idle", "visible" or "only", got ${read.valueText}`,
            'write a static literal (`hydrate="load" | "idle" | "visible" | "only"`) or remove the attribute to use the island default',
          );
        }
        if (read.kind === 'valid') {
          hydrate = read.value;
          hydrateExplicit = true;
          hydrateSlotPresent = true;
        }
        continue;
      }
      if (name === 'key') continue;
      const init = prop.initializer;
      if (init === undefined) {
        attrs.push([name, '']);
        attributeNames.add(name.toLowerCase());
        props.push({ name, kind: 'primitive', serializable: true });
        continue;
      }
      if (ts.isStringLiteral(init)) {
        if (!attributeNames.has(name.toLowerCase())) {
          attrs.push([name, init.text]);
          attributeNames.add(name.toLowerCase());
        }
        if (name === 'class') this.collectClassCandidates(init.text);
        props.push({ name, kind: 'primitive', serializable: true });
        continue;
      }
      if (!ts.isJsxExpression(init) || init.expression === undefined) {
        return failLocated(
          prop,
          'OEC9011',
          `prop "${name}" on <${componentName}> must be a literal or a serializable expression`,
          'pass a primitive literal, plain object/array literal or declared prop read',
        );
      }
      const expr = unwrapServerExpression(init.expression);
      if (name === 'ref') {
        return failLocated(
          prop,
          'OEC9031',
          'refs are a client-only construct — a server function component renders static HTML and may not carry a ref. Move the ref to a client island.',
          'remove the ref from the server page call site or move it into a live component',
        );
      }
      const result = checkSerializablePropExpression(expr, {
        sourceFile,
        parameters,
      });
      props.push({
        name,
        kind: result.kind,
        serializable: result.serializable,
        ...(result.reason === undefined ? {} : { reason: result.reason }),
      });
      if (!result.serializable) {
        return failLocated(
          prop,
          COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
          `prop "${name}" on <${componentName}> is not statically serializable across the server page/static parent → live island boundary: ${result.reason ?? 'non-serializable expression'}`,
          'pass only primitives or plain JSON objects/arrays across the server → island boundary; move callbacks/collections/Signals into a live parent component composing a live child in-memory',
        );
      }
      if (this.expressionContainsAwait(expr)) {
        if (!ts.isAwaitExpression(expr)) {
          return failLocated(
            prop,
            'OEC9032',
            `a live component prop "${name}" admits one whole-value await only`,
            `bind the awaited value to a const first or write ${name}={await load()}`,
          );
        }
        // Whole-value await crosses as a resolved serializable runtime value.
        const awaited = this.serverAwaitExpression(expr as ts.AwaitExpression);
        const partIndex = this.addPart(
          { k: 'prop', signal: `prop_${name}`, name, path },
          path,
          elementId,
        );
        this.serverAttributeReads.set(partIndex, awaited);
        continue;
      }
      const valueText = `(${expr.getText(sourceFile)})`;
      const partIndex = this.addPart(
        { k: 'prop', signal: `prop_${name}`, name, path },
        path,
        elementId,
      );
      this.serverAttributeReads.set(partIndex, valueText);
    }
    if (hydrateSlotPresent) {
      attrs.push([ISLAND_HYDRATE_ATTRIBUTE, hydrate!]);
    }
    const clientOnly =
      live.clientOnly === true || live.defaultHydrate === 'only' || hydrate === 'only';
    if (!clientOnly) this.ssrCalls.add(elementId);
    const lowered = hydrate === 'only' ? [] : this.lowerChildren(children, false, path);
    const fact: ComponentCallSiteFact = {
      file,
      line: (() => {
        const pos = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile));
        return pos.line + 1;
      })(),
      column: (() => {
        const pos = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile));
        return pos.character + 1;
      })(),
      start: opening.getStart(sourceFile),
      end: opening.getEnd(),
      component: componentName,
      tag,
      boundary: 'server-to-island',
      ...(hydrate === undefined ? {} : { hydrate: hydrate as ComponentCallSiteFact['hydrate'] }),
      hydrateExplicit,
      props,
    };
    this.server.liveCallSites?.push(fact);
    return this.addElement(elementId, tag, attrs, lowered);
  },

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
    children: readonly ts.JsxChild[],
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
          'function component; use the registered tag name for a custom element)',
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
        const operand = unwrapServerExpression(prop.expression);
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
        this.fail(prop, 'OEC9031', serverEventHandlerRefusal(propName));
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
      const expr = unwrapServerExpression(initializer.expression!);
      const field = this.fieldAccess(expr);
      if (field !== null) {
        propsEntries.push([propName, `${this.server.parameter}.${field}`]);
        continue;
      }
      if (
        serverLocalRoot(expr, this.server.localBindings) !== null ||
        pureServerExpressionAnchor(expr, {
          parameter: this.server.parameter,
          fieldNames: this.fieldNames,
          localBindings: this.server.localBindings,
          promiseFields: this.server.promiseFields,
          allowNestedProps: true,
        }) !== null
      ) {
        propsEntries.push([propName, expr.getText(this.sf)]);
        continue;
      }
      if (ts.isAwaitExpression(expr)) {
        propsEntries.push([propName, this.serverAwaitExpression(expr)]);
        continue;
      }
      if (this.expressionContainsAwait(expr)) {
        this.fail(prop, 'OEC9032', serverAwaitRefusal('componentProp'));
      }
      const literal = literalValue(expr);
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
      const value = unwrapServerExpression(branch);
      if (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) {
        this.fail(
          sourceNode,
          'OEC9011',
          "conditional class branches must be string literals: class={props.active ? 'a' : 'b'}",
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
