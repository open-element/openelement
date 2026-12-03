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

import ts from 'typescript';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { VOID_TAGS } from '@openelement/protocol/part-program';
import {
  isSafeAttributeName,
  literalValue,
  primitiveText,
  unwrapExpression,
} from './analyze-module.ts';
import { classifyIntrinsicAttribute } from './attribute-classification.ts';
import type { ProgramTreeNode } from '@openelement/protocol/part-program';
import {
  BRANCH_BOUNDARY,
  cleanJsxText,
  hasMeaningfulJsxChild,
  serverAwaitRefusal,
  serverLocalRoot,
} from './lower-program-support.ts';
import type { Lowering } from './lower-program-core.ts';

export const elementMethods = {
  lowerElement(
    this: Lowering,
    tagNameNode: ts.JsxTagNameExpression,
    attributes: ts.JsxAttributes,
    children: ts.JsxChild[],
    path: number[],
    sourceNode: ts.Node,
    staticOnly = false,
  ): ProgramTreeNode {
    const tag = tagNameNode.getText(this.sf);
    // Server function components (alpha15 server lane): an uppercase JSX tag
    // An uppercase tag calls an imported server function component directly.
    if (ts.isIdentifier(tagNameNode) && /^[A-Z]/.test(tag)) {
      return this.lowerComponentElement(tagNameNode, attributes, children, path);
    }
    // alpha.8: custom-element hosts (<x-y>) are admitted as nested hosts — the
    // page/layout composition renders them as host tags that the server entry
    // expands per the SSR admission plan. They carry static literal attributes
    // or this.<property> bindings (lowered as prop Parts so the server
    // serializer emits them as host attributes and the client claim assigns
    // them as JS properties). Children are the host's light content (slot
    // projection is platform behavior) and lower with the ordinary grammar;
    // event handlers and refs on hosts still fail closed.
    const isCustomHost = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(tag);
    if (!/^[a-z][a-z0-9]*$/.test(tag) && !isCustomHost) {
      this.fail(
        tagNameNode,
        'OEC9010',
        `component tag <${tag}> is outside the compiler grammar (intrinsic lowercase elements and custom-element hosts only) — custom elements compose by tag name — use the tag string, not the class value`,
      );
    }
    const tagReason = forbiddenSinkReason('tag', tag);
    if (tagReason !== null) this.fail(tagNameNode, 'OEC9010', tagReason);
    const attrs: Array<[string, string]> = [];
    const elementId = this.nextElementId();
    // Server function components: a build-admitted compiled host renders
    // through `__ssr` — the component path's literal runtime function. The
    // recording rides the ordinary host walk (attributes cross as raw props).
    if (isCustomHost && this.server.compiledTags.has(tag)) {
      this.ssrCalls.add(elementId);
    }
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
            'explicitly (a literal or a this.<property> sink)',
        );
      }
      const name = this.normalizeAttributeName(prop.name.getText(this.sf));
      const init = prop.initializer;
      if (name === 'trustedHtml') continue;
      if (/^on[A-Z]/.test(name)) {
        this.fail(
          prop,
          'OEC9031',
          `event handlers are a client-only construct — a server function component renders ` +
            `static HTML and may not carry ${name}; interactivity belongs to an @element island ` +
            '(a compiled component), not to server markup',
        );
      }
      if (!isSafeAttributeName(name) && name !== 'innerHTML') {
        this.fail(
          prop,
          'OEC9011',
          `attribute name "${name}" is unsafe — names must be valid HTML attribute names, not ` +
            'event handlers (on*) or forbidden sinks; use an admitted attribute name',
        );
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
          this.fieldAccess(unwrapExpression(init.expression)) !== null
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
        continue;
      }
      if (ts.isStringLiteral(init)) {
        attrs.push([name, init.text]);
        if (name === 'class') this.collectClassCandidates(init.text);
        continue;
      }
      if (!ts.isJsxExpression(init) || !init.expression) {
        this.fail(
          prop,
          'OEC9011',
          `attribute "${name}" must be a literal or a supported expression`,
        );
      }
      const expr = unwrapExpression(init.expression);
      if (name === 'ref') {
        this.fail(
          prop,
          'OEC9031',
          'refs are a client-only construct — a server function component renders static HTML ' +
            'and may not carry a ref; element access belongs to an @element island (a compiled ' +
            'component), not to server markup',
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
        // alpha15: a when-branch element admits `this.<property>` attribute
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
      const literal = literalValue(expr, this.sf);
      if (literal === undefined) {
        this.fail(
          prop,
          'OEC9011',
          `attribute "${name}" must be a literal, this.<property>, or a supported expression`,
        );
      }
      const text = primitiveText(literal);
      if (text === null) {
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
    if (
      !isCustomHost &&
      hasHtmlSink &&
      children.some((child) => hasMeaningfulJsxChild(this.sf, child))
    ) {
      this.fail(
        sourceNode,
        'OEC9026',
        'an innerHTML sink target must be otherwise childless (the sink owns its content)',
      );
    }

    const lowered = this.lowerChildren(children, staticOnly, path);
    if (VOID_TAGS.has(tag)) {
      const child = children.find((candidate) => hasMeaningfulJsxChild(this.sf, candidate));
      if (child) {
        this.fail(child, 'OEC9013', `void element <${tag}> may not have children`);
      }
    }
    return this.addElement(elementId, tag, attrs, lowered);
  },

  lowerChildren(
    this: Lowering,
    children: ts.JsxChild[],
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
      if (ts.isJsxElement(child)) {
        lowered.push(
          this.lowerElement(
            child.openingElement.tagName,
            child.openingElement.attributes,
            [...child.children],
            childPath,
            child,
            staticOnly,
          ),
        );
        continue;
      }
      if (ts.isJsxSelfClosingElement(child)) {
        lowered.push(
          this.lowerElement(child.tagName, child.attributes, [], childPath, child, staticOnly),
        );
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
          this.fail(
            sourceNode,
            'OEC9011',
            `attribute name "${name}" is unsafe — names must be valid HTML attribute names, not ` +
              'event handlers (on*) or forbidden sinks; use an admitted attribute name',
          );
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
          this.fail(
            sourceNode,
            'OEC9011',
            `attribute name "${name}" is unsafe — names must be valid HTML attribute names, not ` +
              'event handlers (on*) or forbidden sinks; use an admitted attribute name',
          );
        }
        this.addPart({ k: 'attr', signal, name, path }, path, elementId);
        return;
    }
  },
};

export type ElementMethods = typeof elementMethods;
