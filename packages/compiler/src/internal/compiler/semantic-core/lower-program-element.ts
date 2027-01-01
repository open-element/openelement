/**
 * The lowering element pass: intrinsic-element attributes/classes, children and dynamic attribute sinks.
 *
 * Split out of `lower-program.ts` (Alpha18 bigpass-l2); every body below is the
 * original lowering class's method text moved verbatim. The methods live in a
 * receiver-typed table that `lower-program-core.ts` installs on the ONE
 * `Lowering` prototype: the server-component lowering walks the JSX tree
 * recursively (element → children → expression child → branch/list → element),
 * so a table keeps the bodies byte-identical while every module stays a DAG
 * leaf that imports only the type of the shared receiver.
 */

import { intrinsicTagToken } from './svg-names.ts';
import ts from 'typescript';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import {
  isSafeAttributeName,
  literalValue,
  primitiveText,
  unsafeAttributeNameRefusal,
  unwrapServerExpression,
} from './analyze-module.ts';
import { classifyIntrinsicAttribute, isComponentTag } from './attribute-classification.ts';
import { CompiledElementError } from './compiler-diagnostics.ts';
import {
  checkSerializablePropExpression,
  COMPONENT_JSX_DIAGNOSTIC,
  ISLAND_HYDRATE_ATTRIBUTE,
  parseHydrateAttribute,
} from './component-jsx.ts';
import { locatedDiagnostic } from './diagnostics/index.ts';
import {
  isCustomElementTag,
  isIntrinsicElementTag,
  paragraphNestingError,
} from './module-analysis.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import {
  BRANCH_BOUNDARY,
  cleanJsxText,
  collectExpressionStringLiterals,
  hasMeaningfulJsxChild,
  pureServerExpressionAnchor,
  serverAwaitRefusal,
  serverEventHandlerRefusal,
  serverLocalRoot,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

export const elementMethods = {
  // Row templates and ordinary elements share admission and compiled-host dispatch.
  admitElement(
    this: Lowering,
    node: ts.JsxTagNameExpression,
    tag: string,
    inList = false,
  ): { elementId: string; isCustomHost: boolean } {
    const nestingError = paragraphNestingError(node);
    if (nestingError) this.fail(node, 'OEC9013', nestingError);
    const isCustomHost = isCustomElementTag(tag);
    if (!isIntrinsicElementTag(tag) && !isCustomHost) {
      this.fail(
        node,
        'OEC9010',
        inList
          ? 'list Block item must be an intrinsic lowercase element or a custom-element host — compose by tag name, not class values'
          : `component tag <${tag}> is outside the compiler grammar (intrinsic lowercase elements and custom-element hosts only) — custom elements compose by tag name — use the tag string, not the class value`,
      );
    }
    const reason = forbiddenSinkReason('tag', tag);
    if (reason !== null) this.fail(node, 'OEC9010', reason);
    const elementId = this.nextElementId();
    if (isCustomHost && this.server.compiledTags.has(tag)) this.ssrCalls.add(elementId);
    return { elementId, isCustomHost };
  },

  lowerElement(
    this: Lowering,
    sourceNode: ts.JsxElement | ts.JsxSelfClosingElement,
    path: number[],
    staticOnly = false,
  ): ProgramTreeNode {
    const opening = ts.isJsxElement(sourceNode) ? sourceNode.openingElement : sourceNode;
    const { tagName: tagNameNode, attributes } = opening;
    const children = ts.isJsxElement(sourceNode) ? sourceNode.children : [];
    const tag = intrinsicTagToken(tagNameNode.getText(this.sf));
    // Server function components (alpha15 server lane): an uppercase JSX tag
    // calls an imported server function component directly. An imported LIVE
    // component lowers to its deterministic custom-element host tag instead
    // (ADR-0207 §5).
    if (ts.isIdentifier(tagNameNode) && isComponentTag(tag)) {
      const live = this.server.liveComponents?.get(tag);
      if (live !== undefined) {
        return this.lowerLiveComponentElement(tagNameNode, opening, children, path, live);
      }
      return this.lowerComponentElement(tagNameNode, attributes, children, path);
    }
    const { elementId, isCustomHost } = this.admitElement(tagNameNode, tag);
    const attrs: Array<[string, string]> = [];
    const attributeNames = new Set<string>();
    let trustedHtmlCapability = false;
    for (const prop of attributes.properties) {
      if (ts.isJsxSpreadAttribute(prop)) continue;
      if (this.normalizeAttributeName(prop.name.getText(this.sf)) !== 'trustedHtml') continue;
      const init = prop.initializer;
      trustedHtmlCapability =
        init === undefined ||
        (ts.isJsxExpression(init) && init.expression?.kind === ts.SyntaxKind.TrueKeyword);
      if (!trustedHtmlCapability) {
        this.fail(prop, 'OEC9026', 'trustedHtml capability marker must be the literal true');
      }
    }
    for (const prop of attributes.properties) {
      if (ts.isJsxSpreadAttribute(prop)) {
        this.fail(
          prop,
          'OEC9011',
          'spread attributes are not supported by the compiler grammar — write each attribute ' +
            'explicitly (a literal or a declared prop such as props.label)',
        );
      }
      const name = this.normalizeAttributeName(prop.name.getText(this.sf));
      const init = prop.initializer;
      if (name === 'trustedHtml') continue;
      if (isCustomHost && name === 'hydrate' && this.server.compiledTags.has(tag)) {
        const read = parseHydrateAttribute(this.sf, prop);
        if (read.kind !== 'valid') {
          const diagnostic = locatedDiagnostic(
            this.sf,
            this.sf.fileName,
            prop,
            COMPONENT_JSX_DIAGNOSTIC.HYDRATE_INVALID,
            `the call-site hydrate prop on <${tag}> must be one of "load", "idle", "visible" or "only", got ${read.valueText}`,
            'write a static literal (`hydrate="load" | "idle" | "visible" | "only"`) or remove the attribute to use the island default',
          );
          throw new CompiledElementError([diagnostic]);
        }
        if (!attributeNames.has(ISLAND_HYDRATE_ATTRIBUTE)) {
          attrs.push([ISLAND_HYDRATE_ATTRIBUTE, read.value]);
          attributeNames.add(ISLAND_HYDRATE_ATTRIBUTE);
        }
        continue;
      }
      if (/^on[A-Z]/.test(name)) {
        if (
          isCustomHost &&
          this.server.compiledTags.has(tag) &&
          init !== undefined &&
          ts.isJsxExpression(init) &&
          init.expression !== undefined
        ) {
          const expr = unwrapServerExpression(init.expression);
          const result = checkSerializablePropExpression(expr, {
            sourceFile: this.sf,
            parameters: new Set([this.server.parameter]),
          });
          if (!result.serializable) {
            const diagnostic = locatedDiagnostic(
              this.sf,
              this.sf.fileName,
              prop,
              COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
              `prop "${name}" on <${tag}> is not statically serializable across the server page/static parent → live island boundary: ${result.reason ?? 'non-serializable expression'}`,
              'pass only primitives or plain JSON objects/arrays across the server → island boundary; callbacks belong inside a live component composing a live child in-memory',
            );
            throw new CompiledElementError([diagnostic]);
          }
        }
        this.fail(prop, 'OEC9031', serverEventHandlerRefusal(name));
      }
      if (!isSafeAttributeName(name) && name !== 'innerHTML') {
        this.fail(prop, 'OEC9011', unsafeAttributeNameRefusal(name));
      }
      // innerHTML is exempt from the generic name check only so the dynamic
      // trusted-HTML sink path below can admit it; every static or non-field
      // form is a plain attribute and rejected by the same shared predicate.
      if (
        name === 'innerHTML' &&
        !(
          init !== undefined &&
          ts.isJsxExpression(init) &&
          init.expression !== undefined &&
          this.fieldAccess(unwrapServerExpression(init.expression)) !== null
        )
      ) {
        this.fail(
          prop,
          'OEC9011',
          'attribute name "innerHTML" is unsafe as a static attribute — innerHTML opens only ' +
            'through the trusted-HTML sink: bind an Object-typed trustedHtml(...) property and ' +
            'carry the literal trustedHtml marker',
        );
      }
      if (this.lowerStaticAttribute(prop, name, attributeNames, attrs)) continue;
      if (!init || !ts.isJsxExpression(init) || !init.expression) {
        this.fail(
          prop,
          'OEC9011',
          `attribute "${name}" must be a literal or a supported expression`,
        );
      }
      const expr = unwrapServerExpression(init.expression);
      if (name === 'ref') {
        this.fail(
          prop,
          'OEC9031',
          'refs are a client-only construct — a server function component renders static HTML ' +
            'and may not carry a ref. Move the ref to a client island.',
        );
      }
      // Inline conditional class (#1556): admitted on intrinsic elements in
      // the dynamic grammar. Block branches keep their boundary — a branch
      // admits plain attribute sinks only, and a synthesized conditional-class
      // computed is one dynamic form too many inside one — and
      // custom-element hosts keep today's diagnostics. Both fail closed here
      // with the located boundary diagnostic instead of the generic
      // unsupported-expression one.
      if (this.expressionContainsAwait(expr)) {
        this.fail(prop, 'OEC9032', serverAwaitRefusal('attribute'));
      }
      if (name === 'class' && ts.isConditionalExpression(expr)) {
        if (staticOnly) {
          this.fail(
            prop,
            'OEC9012',
            `${BRANCH_BOUNDARY} — an inline conditional class cannot bind inside a branch`,
          );
        }
        if (!isCustomHost) {
          this.lowerConditionalClass(expr, path, prop, elementId);
          continue;
        }
      }
      const propsField = this.fieldAccess(expr);
      const local = propsField === null ? serverLocalRoot(expr, this.server.localBindings) : null;
      const field = propsField ?? local;
      if (field !== null) {
        if (local !== null) this.serverAttributeReads.set(this.parts.length, expr.getText(this.sf));
        this.refusePromiseField(expr, prop, 'attribute');
        // A when-branch element admits prop-based attribute
        // sinks — the sink Part's path is branch-relative (the branch tree has
        // no anchors of its own), the runtime binds it branch-scoped, and the
        // serializer attributes it by the branch element's own id. Events and
        // refs failed above; this is the whole widening.
        // Security sinks are classified before host lowering: an innerHTML sink
        // is the same TrustedHtml boundary on an intrinsic element and on a
        // custom-element host, so the custom-host prop lowering below must not
        // be able to skip the capability admission.
        if (name === 'innerHTML') {
          this.lowerDynamicAttribute(
            name,
            field,
            tag,
            path,
            prop,
            elementId,
            trustedHtmlCapability,
          );
          continue;
        }
        if (isCustomHost) {
          // Host attributes cross the SSR boundary as host attributes: lower
          // every dynamic host attribute as a prop Part so the serializer
          // emits it and the client claim assigns it as a JS property.
          const propReason = forbiddenSinkReason('prop', name);
          if (propReason !== null) {
            this.fail(
              prop,
              'OEC9011',
              `property sink name "${name}" is unsafe — prototype-pollution primitives are on ` +
                'the shared deny list on every boundary; rename the attribute',
            );
          }
          this.addPart({ k: 'prop', signal: field, name, path }, path, elementId);
          continue;
        }
        this.lowerDynamicAttribute(name, field, tag, path, prop, elementId, trustedHtmlCapability);
        continue;
      }
      const literal = literalValue(expr);
      if (literal === undefined) {
        // Pure server attribute expressions (ternaries, template literals,
        // `??`/`&&`/`||`/`+`, nested `props.a.b`). `innerHTML` and conditional
        // `class` on a custom host keep their stricter boundaries.
        const allowCustomHostPure =
          !isCustomHost || !(name === 'class' && ts.isConditionalExpression(expr));
        const pureAnchor =
          allowCustomHostPure && name !== 'innerHTML'
            ? pureServerExpressionAnchor(expr, {
                parameter: this.server.parameter,
                fieldNames: this.fieldNames,
                localBindings: this.server.localBindings,
                promiseFields: this.server.promiseFields,
                allowNestedProps: true,
              })
            : null;
        if (pureAnchor !== null) {
          if (isCustomHost) {
            const propReason = forbiddenSinkReason('prop', name);
            if (propReason !== null) {
              this.fail(
                prop,
                'OEC9011',
                `property sink name "${name}" is unsafe — prototype-pollution primitives are on ` +
                  'the shared deny list on every boundary; rename the attribute',
              );
            }
            this.serverAttributeReads.set(this.parts.length, expr.getText(this.sf));
            this.addPart({ k: 'prop', signal: pureAnchor, name, path }, path, elementId);
            continue;
          }
          if (name === 'class') {
            collectExpressionStringLiterals(expr, (text) => this.collectClassCandidates(text));
          }
          this.serverAttributeReads.set(this.parts.length, expr.getText(this.sf));
          this.lowerDynamicAttribute(name, pureAnchor, tag, path, prop, elementId, false);
          continue;
        }
        if (isCustomHost && this.server.compiledTags.has(tag)) {
          const result = checkSerializablePropExpression(expr, {
            sourceFile: this.sf,
            parameters: new Set([this.server.parameter]),
          });
          if (!result.serializable) {
            const diagnostic = locatedDiagnostic(
              this.sf,
              this.sf.fileName,
              prop,
              COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
              `prop "${name}" on <${tag}> is not statically serializable across the server page/static parent → live island boundary: ${result.reason ?? 'non-serializable expression'}`,
              'pass only primitives or plain JSON objects/arrays across the server → island boundary; move callbacks/collections/Signals into a live parent component composing a live child in-memory',
            );
            throw new CompiledElementError([diagnostic]);
          }
          if (!(name === 'class' && ts.isConditionalExpression(expr))) {
            const partIndex = this.addPart(
              { k: 'prop', signal: `prop_${name}`, name, path },
              path,
              elementId,
            );
            this.serverAttributeReads.set(partIndex, expr.getText(this.sf));
            continue;
          }
        }
        this.fail(
          prop,
          'OEC9011',
          `attribute "${name}" must be a literal, a declared prop such as props.label, or a supported expression ` +
            `(e.g. ${this.server.parameter}.ok ? 'a' : 'b', \`prefix-\${${this.server.parameter}.id}\`, or compute it in a setup const)`,
        );
      }
      const text = primitiveText(literal);
      if (text === null) {
        if (isCustomHost && this.server.compiledTags.has(tag)) {
          const partIndex = this.addPart(
            { k: 'prop', signal: `prop_${name}`, name, path },
            path,
            elementId,
          );
          this.serverAttributeReads.set(partIndex, expr.getText(this.sf));
          continue;
        }
        this.fail(
          prop,
          'OEC9011',
          `attribute "${name}" only accepts primitive literal values — use a string, number or ` +
            'boolean literal (objects and arrays have no attribute form)',
        );
      }
      if (literal === false || literal === null) continue;
      attrs.push([name, literal === true ? '' : (text ?? '')]);
      if (name === 'class' && literal !== true && text !== null) this.collectClassCandidates(text);
    }

    // Sink ownership is the owning element's identity, never the path: branch
    // element addresses are branch-relative, so sibling branches share one.
    const hasHtmlSink = this.parts.some(
      (part) => part.k === 'html' && part.location.node === elementId,
    );
    if (trustedHtmlCapability && !hasHtmlSink) {
      this.fail(sourceNode, 'OEC9026', 'trustedHtml capability marker requires an innerHTML sink');
    }
    if (!isCustomHost && hasHtmlSink && children.some((child) => hasMeaningfulJsxChild(child))) {
      this.fail(
        sourceNode,
        'OEC9026',
        'an innerHTML sink target must be otherwise childless (the sink owns its content)',
      );
    }

    const lowered = this.lowerChildren(children, staticOnly, path);
    if (VOID_TAGS.has(tag)) {
      const child = children.find((candidate) => hasMeaningfulJsxChild(candidate));
      if (child) {
        this.fail(child, 'OEC9013', `void element <${tag}> may not have children`);
      }
    }
    return this.addElement(elementId, tag, attrs, lowered);
  },

  // Call only after the element or item grammar has admitted the name.
  lowerStaticAttribute(
    this: Lowering,
    prop: ts.JsxAttribute,
    name: string,
    attributeNames: Set<string>,
    attrs: Array<[string, string]>,
  ): boolean {
    const init = prop.initializer;
    const attributeKey = name.toLowerCase();
    if (attributeNames.has(attributeKey)) {
      this.fail(
        prop,
        'OEC9011',
        `duplicate attribute "${name}" is unsupported — remove one; an element admits each ` +
          'attribute once',
      );
    }
    attributeNames.add(attributeKey);
    if (!init) {
      attrs.push([name, '']);
      return true;
    }
    if (ts.isStringLiteral(init)) {
      attrs.push([name, init.text]);
      if (name === 'class') this.collectClassCandidates(init.text);
      return true;
    }
    return false;
  },

  lowerChildren(
    this: Lowering,
    children: readonly ts.JsxChild[],
    staticOnly: boolean,
    elementPath: number[],
  ): ProgramTreeNode[] {
    const lowered: ProgramTreeNode[] = [];
    for (const child of children) {
      const childPath = [...elementPath, lowered.length];
      if (ts.isJsxText(child)) {
        const value = cleanJsxText(child.text);
        if (value === '') continue;
        lowered.push({ k: 'text', value });
        continue;
      }
      if (ts.isJsxExpression(child)) {
        const loweredChild = this.lowerExpressionChild(child, staticOnly, childPath);
        if (loweredChild) lowered.push(loweredChild);
        continue;
      }
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
        lowered.push(this.lowerElement(child, childPath, staticOnly));
        continue;
      }
      this.fail(
        child,
        'OEC9013',
        "JSX fragments and spreads are outside the compiler grammar — wrap the fragment's " +
          'children in a single element',
      );
    }
    return lowered;
  },

  lowerDynamicAttribute(
    this: Lowering,
    name: string,
    signal: string,
    tag: string,
    path: number[],
    sourceNode: ts.Node,
    elementId: string,
    trustedHtmlCapability: boolean,
  ): void {
    // The one shared classification (`attribute-classification.ts`): production
    // lowering and the Semantic IR builder must answer "what does this attribute
    // mean?" identically. Event/key/ref names are dispatched before attribute
    // lowering runs; if one ever reached this path it lands on the generic
    // attribute branch, exactly what the pre-extraction fallthrough did.
    switch (classifyIntrinsicAttribute(name, tag)) {
      case 'class':
        this.addPart({ k: 'class', signal, path }, path, elementId);
        return;
      case 'style':
        this.addPart({ k: 'style', signal, path }, path, elementId);
        return;
      case 'html':
        // Trusted-HTML sink: the marker admits the sink at compile time and the
        // Object-typed signal must carry the runtime TrustedHtml capability.
        if (this.fieldTypes.get(signal) !== 'object') {
          this.fail(
            sourceNode,
            'OEC9026',
            'innerHTML sinks require an Object-typed TrustedHtml property',
          );
        }
        if (!trustedHtmlCapability) {
          this.fail(
            sourceNode,
            'OEC9026',
            'innerHTML sinks require the explicit trustedHtml capability marker',
          );
        }
        if (VOID_TAGS.has(tag)) {
          this.fail(
            sourceNode,
            'OEC9026',
            `void element <${tag}> cannot carry an innerHTML sink — move the sink to a ` +
              'container element (e.g. <div>)',
          );
        }
        this.addPart({ k: 'html', signal, path }, path, elementId);
        return;
      case 'boolean':
        if (forbiddenSinkReason('bool', name) !== null) {
          this.fail(sourceNode, 'OEC9011', unsafeAttributeNameRefusal(name));
        }
        this.addPart({ k: 'bool', signal, name, path }, path, elementId);
        return;
      case 'property':
        if (forbiddenSinkReason('prop', name) !== null) {
          this.fail(
            sourceNode,
            'OEC9011',
            `property sink name "${name}" is unsafe — prototype-pollution primitives are on the ` +
              'shared deny list on every boundary; rename the sink',
          );
        }
        this.addPart({ k: 'prop', signal, name, path }, path, elementId);
        return;
      case 'event':
      case 'key':
      case 'ref':
      case 'attribute':
        if (forbiddenSinkReason('attr', name) !== null) {
          this.fail(sourceNode, 'OEC9011', unsafeAttributeNameRefusal(name));
        }
        this.addPart({ k: 'attr', signal, name, path }, path, elementId);
        return;
    }
  },
};

export type ElementMethods = typeof elementMethods;
