/**
 * Server-only TSX function components: the generative constructor emitter.
 *
 * Extracted verbatim from `server-component.ts` (Alpha18 wave 5, L2): the one
 * walk over the lowered tree that turns admitted nodes into
 * `__h`/`__t`/`__ssr`/direct-call code. Static attribute values are
 * compile-time literals; every dynamic value enters through a helper boundary.
 *
 * Code-construction boundary (CodeQL js/bad-code-sanitization #4238, FRM-05):
 * every value this class splices into the generated module is either an
 * `JSON.stringify`-quoted string literal (the ECMAScript QuoteJSONString
 * escaping for a TS string literal) or a name validated by `identifier()`
 * below; ordering-comparison operands are finite numeric literals only
 * (protocol `conditionLiteralAllowed`). The artifact is a standalone TS module
 * returned to the host build's transform — never inlined into HTML — so the
 * query's script-embedding model does not apply. Evidence and the hostile-input
 * regression live in this batch's REL-02 CodeQL disposition record and in the
 * server-component-codegen-boundary regression test.
 */

import ts from 'typescript';
import { type CompilerFail } from './compiler-diagnostics.ts';
import type { Lowering } from './lower-program.ts';
import {
  type ProgramCondition,
  type ProgramPart,
  type ProgramTreeNode,
} from '@openelement/protocol/part-program';

/** The one identifier shape the generated module may carry (see `identifier`). */
const CODEGEN_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * The generated-constructor expression builder: one walk over the lowered
 * tree that turns admitted nodes into `__h`/`__t`/`__ssr`/direct-call code.
 * Static attribute values are compile-time literals; every dynamic value
 * enters through a helper boundary.
 *
 * Code-construction boundary (CodeQL js/bad-code-sanitization #4238, FRM-05):
 * every value this class splices into the generated module is either an
 * `JSON.stringify`-quoted string literal (the ECMAScript QuoteJSONString
 * escaping for a TS string literal) or a name validated by `identifier()`
 * below; ordering-comparison operands are finite numeric literals only
 * (protocol `conditionLiteralAllowed`). The artifact is a standalone TS module
 * returned to the host build's transform — never inlined into HTML — so the
 * query's script-embedding model does not apply. Evidence and the hostile-input
 * regression live in this batch's REL-02 CodeQL disposition record and in the
 * server-component-codegen-boundary regression test.
 */
export class ConstructorEmitter {
  // Plain field declarations, not parameter properties: the compiler's
  // shipped source runs under Node's strip-only transform inside packed
  // consumers, which rejects the parameter-property syntax.
  private readonly sf: ts.SourceFile;
  private readonly lowering: Lowering;
  private readonly parameter: string;
  private readonly fail: CompilerFail;

  constructor(sf: ts.SourceFile, lowering: Lowering, parameter: string, fail: CompilerFail) {
    this.sf = sf;
    this.lowering = lowering;
    this.parameter = parameter;
    this.fail = fail;
    // Every generated member access is based on this name (`props.name`):
    // assert it once, at the boundary that owns it.
    this.identifier(parameter, 'the props parameter');
  }

  /**
   * The codegen identifier boundary: every lowering-produced name the emitter
   * splices into an IDENTIFIER position of the generated module
   * (`props.<signal>`, `item.<field>`, the component binding) must be a plain
   * ES identifier. Anything else would leave its slot and inject arbitrary
   * source into the artifact, so a non-identifier fails the compile CLOSED —
   * same diagnostic shape as the lowering's own "must be a plain identifier"
   * refusals, never a silent fallback or a dropped sink. The lowering
   * validates most names on the way in; this is the one boundary every
   * emitted name passes, so a future lowering change cannot silently widen
   * the splice.
   */
  private identifier(name: string, what: string): string {
    if (!CODEGEN_IDENTIFIER.test(name)) {
      this.fail(
        this.sf,
        'OEC9032',
        `${what} "${name}" is not a plain identifier — the generated module writes it into an ` +
          'identifier position, so the compiler refuses to emit it',
      );
    }
    return name;
  }

  emit(root: ProgramTreeNode): string {
    return this.node(root);
  }

  private sinksOf(elementId: string): ProgramPart[] {
    return this.lowering.parts.filter((part) => part.location?.node === elementId);
  }

  /**
   * The slot-name expression for one child of a `__ssr` host: the child's
   * static `slot` attribute as a literal, else its dynamic attr sink named
   * `slot` (the same props read the emitted attribute takes), else `''` — the
   * default slot. Text and Part children are always default-slot: the class
   * path's own `slotNameOf` reads exactly these sources.
   */
  private slotNameExpressionOf(child: ProgramTreeNode): string {
    if (child.k !== 'el') return "''";
    const staticSlot = child.attrs.find(([name]) => name === 'slot')?.[1];
    if (staticSlot !== undefined) return JSON.stringify(staticSlot);
    for (const sink of this.sinksOf(child.id)) {
      if (sink.k === 'attr' && (sink as { name?: string }).name === 'slot') {
        const signal = (sink as { signal: string }).signal;
        return `${this.parameter}.${this.identifier(signal, 'the slot sink')}`;
      }
    }
    return "''";
  }

  private conditionText(test: ProgramCondition): string {
    const ref = `${this.parameter}.${this.identifier(test.signal, 'the condition signal')}`;
    switch (test.op) {
      case 'truthy':
        return test.value ? ref : `!${ref}`;
      case 'equals':
        return `${ref} === ${JSON.stringify(test.value)}`;
      case 'not-equals':
        return `${ref} !== ${JSON.stringify(test.value)}`;
      case 'greater-than':
        return `${ref} > ${String(test.value)}`;
      case 'greater-or-equal':
        return `${ref} >= ${String(test.value)}`;
      case 'less-than':
        return `${ref} < ${String(test.value)}`;
      case 'less-or-equal':
        return `${ref} <= ${String(test.value)}`;
    }
    return this.fail(this.sf, 'OEC9013', `unsupported condition ${String(test.op)}`);
  }

  private node(node: ProgramTreeNode): string {
    if (node.k === 'text') {
      // Static text rides the SAME runtime text boundary as dynamic text —
      // one channel, no second escaper anywhere in the pipeline.
      return `__t(${JSON.stringify(node.value)})`;
    }
    if (node.k === 'ival') {
      const field = this.identifier(node.field ?? 'item', 'the item field');
      return `__t(item.${field})`;
    }
    if (node.k === 'part') {
      const part = this.lowering.parts[node.index];
      if (part.k === 'text') {
        // The composition channel: `children` is compiler-produced HTML from
        // the caller's own compiled markup (the same trust level as an
        // `__ssr` result) and crosses raw; every other signal is escaped text.
        if (part.signal === 'children') return `(${this.parameter}.children ?? '')`;
        return `__t(${this.parameter}.${this.identifier(part.signal, 'the text sink')})`;
      }
      if (part.k === 'when') {
        const on = this.node(part.on[0]);
        const off = this.node(part.off[0]);
        return `(${this.conditionText(part.test)} ? ${on} : ${off})`;
      }
      if (part.k === 'each') {
        const signal = this.identifier(part.signal, 'the list sink');
        // codeql[js/bad-code-sanitization] Standalone TS emission, not HTML: recursive children use JSON-quoted literals and OEC9032-validated identifiers, covered by server-component-codegen-boundary.
        return `${this.parameter}.${signal}.map((item) => ${this.node(part.item[0])}).join('')`;
      }
      return this.fail(
        this.sf,
        'OEC9013',
        `sink ${part.k} cannot anchor in server function output`,
      );
    }
    // Element node. An await text slot is recorded beside the tree so the
    // protocol node vocabulary stays unchanged; it is not a tag.
    const awaitedSlot = this.lowering.serverExpressionSlots?.get(node.id);
    if (awaitedSlot !== undefined) return awaitedSlot;
    const componentCall = this.lowering.componentCalls.get(node.id);
    if (componentCall !== undefined) {
      const entries = componentCall.propsEntries.map(
        ([name, value]) => `${JSON.stringify(name)}: ${value}`,
      );
      if (componentCall.children.length > 0) {
        entries.push(
          `${JSON.stringify('children')}: [${componentCall.children
            .map((child) => this.node(child))
            .join(', ')}].join('')`,
        );
      }
      const component = this.identifier(componentCall.component, 'the nested component binding');
      const call = `${component}({ ${entries.join(', ')} })`;
      // A partial lowering (the identifier-boundary fixture) has no async table.
      const asyncChild = this.lowering.isServerAsyncComponent?.(component) === true;
      return asyncChild ? `await ${call}` : call;
    }
    const sinks = this.sinksOf(node.id);
    const isSsr = this.lowering.ssrCalls.has(node.id);
    const attrEntries: string[] = [];
    for (const [name, value] of node.attrs) {
      attrEntries.push(`${JSON.stringify(name)}: ${JSON.stringify(value)}`);
    }
    for (const part of sinks) {
      if (part.k === 'event' || part.k === 'ref') {
        // Unreachable: the walk refuses both in server mode.
        continue;
      }
      if (part.k === 'html') {
        if (isSsr) {
          this.fail(
            this.sf,
            'OEC9032',
            'a trustedHtml sink cannot cross a __ssr host — pass the trusted value as the ' +
              "component's own property instead",
          );
        }
        const signal = this.identifier(part.signal, 'the innerHTML sink');
        attrEntries.push(`${JSON.stringify('innerHTML')}: ${this.parameter}.${signal}`);
        continue;
      }
      if (part.k === 'class') {
        // The class sink takes the same identifier boundary as every other
        // name splice: the IR validator and the lowering both guarantee a
        // plain identifier today, but the emitter's contract is that a name
        // it writes into an identifier position is validated HERE (the one
        // boundary every emitted name passes), so a future producer cannot
        // widen the splice silently.
        const signal = this.identifier(part.signal, 'the class sink');
        const synthesized = this.lowering.synthesizedFields.find((field) => field.name === signal);
        const value = synthesized
          ? `(${synthesized.computed.body.getText(this.sf)})`
          : `${this.parameter}.${signal}`;
        attrEntries.push(`${JSON.stringify('class')}: ${value}`);
        continue;
      }
      // attr / bool / prop / style: the raw prop value crosses (attributes
      // for tags, props for __ssr hosts); __h escapes at the wire. class and
      // style Parts carry no attribute name of their own.
      if (part.k === 'style') {
        const signal = this.identifier(part.signal, 'the style sink');
        attrEntries.push(`${JSON.stringify('style')}: ${this.parameter}.${signal}`);
        continue;
      }
      const signal = this.identifier(part.signal, 'the attribute sink');
      attrEntries.push(
        `${JSON.stringify((part as { name: string }).name)}: ${this.parameter}.${signal}`,
      );
    }
    // Per-item attribute slots ([name, itemField]) resolve from the enclosing
    // each template's own `item` parameter — the same binding the `ival` text
    // slots read. They ride as props (this is the __ssr/host channel) and
    // `__h` re-applies the value semantics the class serializer's
    // itemAttributeEmission owns: `true` emits a bare attribute,
    // false/null/undefined omit, anything else serializes with String().
    for (const [name, field] of node.iattrs ?? []) {
      const itemField = this.identifier(field, 'the item attribute field');
      attrEntries.push(`${JSON.stringify(name)}: item.${itemField}`);
    }
    const attrsText = `{ ${attrEntries.join(', ')}${attrEntries.length > 0 ? ' ' : ''}}`;
    if (isSsr) {
      // A __ssr host keeps its children: the compiled children channel hands
      // them over as the composition record — authored-order [slotName, html]
      // pairs (the child's static `slot` attribute; '' is the default slot).
      // The runtime delivers the form the host's own root mode takes (light:
      // slot projections; shadow: light DOM after the DSD template), exactly
      // like the class path's nested expansion. A childless host keeps the
      // two-argument call — byte-identical to the pre-composition lane.
      const childNodes = node.children;
      if (childNodes.length === 0) {
        return `__ssr(${JSON.stringify(node.tag)}, ${attrsText})`;
      }
      const groupEntries = childNodes.map(
        (child) => `[${this.slotNameExpressionOf(child)}, ${this.node(child)}]`,
      );
      return `__ssr(${JSON.stringify(node.tag)}, ${attrsText}, undefined, { groups: [${groupEntries.join(', ')}] })`;
    }
    const children = node.children.map((child) => this.node(child));
    return `__h(${JSON.stringify(node.tag)}, ${attrsText}, [${children.join(', ')}])`;
  }
}
