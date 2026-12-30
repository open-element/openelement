/**
 * The expression registry stores lowered expressions separately from the semantic IR.
 *
 * - IR: `ExprId` references, binding references, tracking semantics (`mode`,
 *   `dependencies`), recipe relationships, authored spans.
 * - Registry (this module): `ExprId` → lowered JS text, lexical captures,
 *   source-map segments, lowering provenance (TypeScript version, transformer
 *   version), plus the A1 `reads`/`dependencies` contract the IR will reference.
 *
 * Hard rules implemented here:
 * - **per compilation**: one registry per module/compilation, created by the
 *   caller; there is no module-level mutable state, no cache and no singleton.
 * - **never serialized**: records are plain in-memory data; the registry has no
 *   wire/serialization API and nothing writes it to disk or the browser.
 * - **released after codegen**: the registry holds no `ts.Node` and no
 *   `TransformationResult`; A4/M05 drop the object when codegen is done.
 * - **compiler-private**: not exported from the package entry, excluded from the
 *   packed payload (see `package.json.files`).
 *
 * A1 is the authority for binding identity, reads, captures and dependencies.
 * This module never re-derives the scope semantics: it resolves the authored
 * expression through `ResolvedModule.resolveExpression` and keeps the result.
 * The one adjustment is a boundary fact: reads that live *inside* a JSX subtree
 * move into that JSX's recipe record when the JSX is replaced by a recipe
 * reference (M03-B §6 — the expression only produces a recipe value, the recipe
 * props are evaluated by the recipe). Those reads, and diagnostics located
 * inside the replaced JSX range, are filtered out of this expression's record;
 * the recipe's own expressions are resolved where the recipe is built.
 */

import ts from 'typescript';
import { asyncEventFunction } from './async-event-handlers.ts';
import { isValueIdentifier } from './expression-refusals.ts';
import {
  EXPRESSION_LOWERING_TRANSFORM_VERSION,
  anchorsToSegments,
  isJsxNode,
  lowerExpressionText,
  type LoweredAnchor,
  type RecipeReference,
  type ReplacedJsxSpan,
} from './expression-lowering.ts';
import type { PropsMemberDefault } from './props-parameter.ts';
import type { EmissionSegment } from './source-map.ts';
import { collectRuntimeSignalReads, type RuntimeSignalReads } from './runtime-signal-reads.ts';
import { bindingKey } from './scope-resolution.ts';
import { emptySpan, sourceSpan, unwrapExpression } from './scope-resolution-contract.ts';
import type {
  BindingId,
  EvaluationMode,
  ExpressionResolution,
  ResolvedModule,
  ResolvedRead,
  ScopeDiagnostic,
  SourceSpan,
  UnresolvedRead,
} from './scope-resolution.ts';

/** Expression identity: unique within one compilation, never serialized. */
export type ExprId = string;

/** Lowering provenance recorded for reproducibility (M03-B §9 risk table). */
export interface LoweringProvenance {
  readonly typescriptVersion: string;
  readonly transformerVersion: string;
}

/** One registry record: what the expression becomes (M03-B §4 sidecar). */
export interface LoweredExpressionRecord {
  /** Unique within this compilation; the IR will hold references to it. */
  readonly id: ExprId;
  /** Marker-free, JSX-free lowered JavaScript text (A3 completes erasure). */
  readonly lowered: string;
  /** Authored span of the expression this record was lowered from. */
  readonly authoredSpan: SourceSpan;
  /** Evaluation mode of the expression (M03-A §5 / M03-B §4). */
  readonly mode: EvaluationMode;
  /** A1 reads outside replaced JSX (binding identity, not names). */
  readonly reads: readonly ResolvedRead[];
  /** Subset of `reads`; the lowered text's free lexical captures. */
  readonly captures: readonly BindingId[];
  /** Subset of `reads`; the reactive reads a tracked slot subscribes to. */
  readonly dependencies: readonly BindingId[];
  readonly runtimeSignalReads?: RuntimeSignalReads;
  readonly inlineArrow?: true;
  readonly asyncEvent?: true;
  readonly declarationForm?: 'function';
  /** True when the lowered text dispatches on `__oe_host.__oe_hostElement`. */
  readonly usesHostElement?: true;
  /** A1 unresolved reads outside replaced JSX (always empty when a record exists). */
  readonly unresolvedReads: readonly UnresolvedRead[];
  /** Node-start anchors used to build the source-map segments. */
  readonly anchors: readonly LoweredAnchor[];
  /** Source-map segments in the shared `EmissionSegment` convention. */
  readonly segments: readonly EmissionSegment[];
  readonly provenance: LoweringProvenance;
}

/** One lowering attempt: a record, or the source-located reasons it was refused. */
export interface ExpressionLoweringResult {
  readonly record: LoweredExpressionRecord | null;
  readonly diagnostics: readonly ScopeDiagnostic[];
}

/** Host wiring for one registry: the A1 module plus recipe identity. */
export interface ExpressionRegistryOptions {
  readonly module: ResolvedModule;
  /**
   * Supplies the recipe reference for a JSX node inside the expression.
   * Returning `undefined` fails that expression closed (M03-B §6: JSX is never
   * inlined; the recipe identity comes from the same walk that created it).
   */
  readonly recipeReference: (jsx: ts.Node) => RecipeReference | undefined;
}

/**
 * Per-call lowering options. A18-06 / #1820 adds the destructured-props record
 * name: a read whose resolved binding is a `prop-param-member` lowers to
 * `<propsRecord>.<member>` instead of the body-scope spelling, so it is a LIVE
 * props read (per-read getter semantics) rather than a snapshot local.
 */
export interface LowerExpressionOptions {
  /** The component's named props record, when its parameter is destructured. */
  readonly propsRecord?: string;
  /**
   * A19-01: the props-record access path each destructured binding lowers to,
   * keyed by `bindingKey`. A one-level member needs no entry (the resolver's
   * `propName` IS the path); a NESTED pattern element supplies its full path
   * here (`name` → `['label', 'name']`) so the read stays one live props read
   * of the outermost member.
   */
  readonly propsMemberPaths?: ReadonlyMap<string, readonly string[]>;
  /**
   * A19-01: the authored STATIC parameter default each DEFAULTED destructured
   * binding carries, keyed by `bindingKey`. Unlike `propsMemberPaths` this map
   * holds EVERY defaulted binding — a renamed one-level member included —
   * because a path that keeps caller-resolved props applies the authored
   * default nowhere else, so the read site is the only place the fallback can
   * live.
   */
  readonly propsMemberDefaults?: ReadonlyMap<string, PropsMemberDefault>;
  readonly eventRoot?: ts.FunctionLikeDeclaration;
  readonly setupCondition?: true;
  readonly componentRegistry?: readonly (readonly [key: string, arm: number])[];
  readonly asyncEvent?: true;
}

/** One per compilation; compiler-private and not serializable. */
export interface ExpressionRegistry {
  readonly moduleId: string;
  readonly typescriptVersion: string;
  readonly transformerVersion: string;
  /** Number of lowered records (refused expressions add none). */
  readonly size: number;
  /** Records in deterministic creation order. */
  readonly expressions: readonly LoweredExpressionRecord[];
  /** Look up a record by `ExprId`; `undefined` for unknown or refused ids. */
  get(id: ExprId): LoweredExpressionRecord | undefined;
  /**
   * Lower one authored expression. `node` must belong to the registry module's
   * `sourceFile`. Refused expressions return `record: null` plus diagnostics and
   * never add a record/id.
   */
  lower(
    node: ts.Node,
    mode: EvaluationMode,
    options?: LowerExpressionOptions,
  ): ExpressionLoweringResult;
}

function isInsideRange(
  span: { readonly start: number },
  ranges: readonly ReplacedJsxSpan[],
): boolean {
  return ranges.some((range) => span.start >= range.start && span.start < range.end);
}

interface FilteredResolution {
  readonly reads: readonly ResolvedRead[];
  readonly captures: readonly BindingId[];
  readonly dependencies: readonly BindingId[];
  readonly runtimeSignalReads?: RuntimeSignalReads;
  readonly unresolvedReads: readonly UnresolvedRead[];
  readonly diagnostics: readonly ScopeDiagnostic[];
}

/** Keep only the resolution facts that belong to the lowered text's own site. */
function filterResolution(
  resolution: ExpressionResolution,
  replacedJsxSpans: readonly ReplacedJsxSpan[],
): FilteredResolution {
  if (replacedJsxSpans.length === 0) {
    return {
      reads: resolution.reads,
      captures: resolution.captures,
      dependencies: resolution.dependencies,
      unresolvedReads: resolution.unresolvedReads,
      diagnostics: resolution.diagnostics,
    };
  }
  const reads = resolution.reads.filter((read) => !isInsideRange(read.span, replacedJsxSpans));
  const readKeys = new Set(reads.map((read) => bindingKey(read.binding)));
  const keep = (ids: readonly BindingId[]): BindingId[] =>
    ids.filter((id) => readKeys.has(bindingKey(id)));
  return {
    reads,
    captures: keep(resolution.captures),
    dependencies: keep(resolution.dependencies),
    unresolvedReads: resolution.unresolvedReads.filter(
      (read) => !isInsideRange(read.span, replacedJsxSpans),
    ),
    diagnostics: resolution.diagnostics.filter(
      (diagnostic) => !isInsideRange(diagnostic.span, replacedJsxSpans),
    ),
  };
}

/** Drop reads of the compiler-erased `emit` import from a resolved expression. */
function withoutIntrinsicReads(
  resolution: FilteredResolution,
  intrinsicKeys: ReadonlySet<string>,
): FilteredResolution {
  const reads = resolution.reads.filter((read) => !intrinsicKeys.has(bindingKey(read.binding)));
  return {
    reads,
    captures: resolution.captures.filter((id) => !intrinsicKeys.has(bindingKey(id))),
    dependencies: resolution.dependencies.filter((id) => !intrinsicKeys.has(bindingKey(id))),
    unresolvedReads: resolution.unresolvedReads,
    diagnostics: resolution.diagnostics,
  };
}

/**
 * Rewrite a canonical `emit(name, detail?, options?)` call (a named import of
 * `@openelement/element`, aliases followed) to one native dispatch on the
 * owning host element. The emitted expression adds no shared runtime helper.
 */
function emitDispatchExpression(
  call: ts.CallExpression,
  module: ResolvedModule,
): ts.Expression | undefined {
  const callee = unwrapExpression(call.expression);
  if (!ts.isIdentifier(callee)) return undefined;
  const binding = module.resolveIdentifier(callee);
  const origin = binding?.origin;
  if (
    binding === undefined ||
    binding.role === 'type' ||
    origin?.form !== 'import' ||
    origin.specifier !== '@openelement/element' ||
    origin.importedName !== 'emit'
  ) {
    return undefined;
  }
  if (call.arguments.length < 1 || call.arguments.length > 3) {
    return undefined;
  }
  const [name, detail, options] = call.arguments;
  const properties: ts.ObjectLiteralElementLike[] = [
    ts.factory.createPropertyAssignment('detail', detail ?? ts.factory.createVoidZero()),
    ts.factory.createPropertyAssignment('bubbles', ts.factory.createTrue()),
    ts.factory.createPropertyAssignment('composed', ts.factory.createTrue()),
    ...(options === undefined ? [] : [ts.factory.createSpreadAssignment(options)]),
  ];
  const event = ts.factory.createNewExpression(
    ts.factory.createIdentifier('CustomEvent'),
    undefined,
    [name!, ts.factory.createObjectLiteralExpression(properties, false)],
  );
  const host = ts.factory.createPropertyAccessExpression(
    ts.factory.createPropertyAccessExpression(
      ts.factory.createIdentifier('__oe_host'),
      ts.factory.createIdentifier('__oe_hostElement'),
    ),
    ts.factory.createIdentifier('dispatchEvent'),
  );
  return ts.factory.createCallExpression(host, undefined, [event]);
}

/** The call whose callee is this `emit` identifier, through transparent wrappers. */
function emitCallCalleeOf(identifier: ts.Identifier): ts.CallExpression | undefined {
  let current: ts.Node = identifier;
  for (;;) {
    const parent = current.parent as ts.Node | undefined;
    if (parent === undefined) return undefined;
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isNonNullExpression(parent) ||
      ts.isSatisfiesExpression(parent)
    ) {
      current = parent;
      continue;
    }
    return ts.isCallExpression(parent) && parent.expression === current ? parent : undefined;
  }
}

/** Refuse every authored use of the canonical `emit` import that cannot lower. */
function emitIntrinsicDiagnostics(
  node: ts.Node,
  module: ResolvedModule,
  emitIntrinsicKeys: ReadonlySet<string>,
  sourceFile: ts.SourceFile,
): ScopeDiagnostic[] {
  if (emitIntrinsicKeys.size === 0) return [];
  const diagnostics: ScopeDiagnostic[] = [];
  const visit = (current: ts.Node): void => {
    if (ts.isIdentifier(current) && isValueIdentifier(current)) {
      const binding = module.resolveIdentifier(current);
      if (
        binding !== undefined &&
        binding.role !== 'type' &&
        emitIntrinsicKeys.has(bindingKey(binding.id))
      ) {
        const call = emitCallCalleeOf(current);
        if (call === undefined) {
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_EXPRESSION_INVALID',
            message:
              'emit must be called directly as emit(name, detail?, options?); it cannot be ' +
              'used as a value',
            span: sourceSpan(sourceFile, current),
            origin: 'source',
          });
          return;
        }
        if (call.arguments.some((argument) => ts.isSpreadElement(argument))) {
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_EXPRESSION_INVALID',
            message:
              'emit(...) does not accept spread arguments; pass the event name, optional ' +
              'detail and options explicitly',
            span: sourceSpan(sourceFile, current),
            origin: 'source',
          });
          return;
        }
        if (call.arguments.length < 1 || call.arguments.length > 3) {
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_EXPRESSION_INVALID',
            message:
              'emit(...) expects 1 to 3 arguments (name, detail?, options?); got ' +
              `${call.arguments.length}`,
            span: sourceSpan(sourceFile, current),
            origin: 'source',
          });
          return;
        }
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return diagnostics;
}

/** One identifier spelling that can appear after the props-record dot. */
const PROPS_MEMBER_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * A18-06 / #1820: lower one DESTRUCTURED props member read to the named props
 * record. Binding identity (A1) decides — a shadowing local in a nested scope
 * resolves to a different binding and is never rewritten.
 *
 * A19-01: a NESTED pattern element lowers to its FULL access path
 * (`props.label.name`), which the frontend supplies keyed by binding identity.
 * The read is still ONE live props read of the outermost member, so the
 * dependency and subscription stay a single props member.
 *
 * A19-01 close-out: a DEFAULTED binding lowers to a parenthesized conditional
 * `(props.<path> === void 0 ? <literal> : props.<path>)`. Using `void 0` keeps
 * the comparison correct when a callback binds `undefined`. Supplied values
 * including `false`, `0` and `""` survive. The synthetic literal keeps anchor
 * comments off the authored tree.
 */
function rewritePropsMemberRead(
  module: ResolvedModule,
  propsRecord: string,
  identifier: ts.Identifier,
  paths: ReadonlyMap<string, readonly string[]> | undefined,
  defaults: ReadonlyMap<string, PropsMemberDefault> | undefined,
): ts.Expression | undefined {
  const binding = module.resolveIdentifier(identifier);
  const origin = binding?.origin;
  if (origin === undefined || origin.form !== 'prop-param-member') return undefined;
  const key = binding === undefined ? undefined : bindingKey(binding.id);
  const fallback = key === undefined ? undefined : defaults?.get(key);
  const path = key === undefined ? undefined : paths?.get(key);
  const segments =
    path !== undefined && path.length > 0
      ? path
      : fallback !== undefined && fallback.path.length > 0
        ? fallback.path
        : [origin.propName];
  const access = (): ts.Expression => {
    let expression: ts.Expression = ts.factory.createIdentifier(propsRecord);
    for (const segment of segments) {
      expression = PROPS_MEMBER_IDENTIFIER.test(segment)
        ? ts.factory.createPropertyAccessExpression(expression, segment)
        : ts.factory.createElementAccessExpression(
            expression,
            ts.factory.createStringLiteral(segment),
          );
    }
    return expression;
  };
  if (fallback === undefined) return access();
  const literal =
    fallback.kind === 'string'
      ? ts.factory.createStringLiteral(fallback.text)
      : fallback.kind === 'number'
        ? ts.factory.createNumericLiteral(fallback.text)
        : fallback.text === 'true'
          ? ts.factory.createTrue()
          : ts.factory.createFalse();
  return ts.factory.createParenthesizedExpression(
    ts.factory.createConditionalExpression(
      ts.factory.createBinaryExpression(
        access(),
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.factory.createVoidZero(),
      ),
      ts.factory.createToken(ts.SyntaxKind.QuestionToken),
      literal,
      ts.factory.createToken(ts.SyntaxKind.ColonToken),
      access(),
    ),
  );
}

/**
 * Create the expression registry for one module/compilation.
 *
 * The returned object owns its records; no global state is shared with any
 * other registry. Records are assigned deterministic ids in lowering order.
 */
export function createExpressionRegistry(options: ExpressionRegistryOptions): ExpressionRegistry {
  const { module } = options;
  const sourceFile = module.sourceFile;
  const records: LoweredExpressionRecord[] = [];
  const byId = new Map<ExprId, LoweredExpressionRecord>();
  let ordinal = 0;
  const emitIntrinsicKeys = new Set<string>();
  for (const binding of module.bindings) {
    if (
      binding.origin.form === 'import' &&
      binding.origin.specifier === '@openelement/element' &&
      binding.origin.importedName === 'emit'
    ) {
      emitIntrinsicKeys.add(bindingKey(binding.id));
    }
  }

  const foreign = (): ScopeDiagnostic => ({
    severity: 'error',
    code: 'OEIR_EXPRESSION_FOREIGN',
    message: 'the expression node does not belong to this registry module',
    span: emptySpan(sourceFile.fileName),
    origin: 'module',
  });

  const lower = (
    node: ts.Node,
    mode: EvaluationMode,
    lowerOptions: LowerExpressionOptions = {},
  ): ExpressionLoweringResult => {
    if (node.getSourceFile() !== sourceFile) {
      return { record: null, diagnostics: [foreign()] };
    }
    const nativeDeclaration =
      mode === 'setup' &&
      ts.isFunctionDeclaration(node) &&
      node.name !== undefined &&
      node.body !== undefined &&
      node.asteriskToken === undefined &&
      !ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
    if (
      !nativeDeclaration &&
      !ts.isExpression(node) &&
      !isJsxNode(node) &&
      !(mode === 'setup' && ts.isObjectBindingPattern(node)) &&
      !(lowerOptions.setupCondition === true && mode === 'setup' && ts.isIfStatement(node)) &&
      !(lowerOptions.asyncEvent === true && mode === 'setup' && ts.isFunctionDeclaration(node))
    ) {
      return {
        record: null,
        diagnostics: [
          {
            severity: 'error',
            code: 'OEIR_EXPRESSION_INVALID',
            message: 'only an expression or a JSX node can be lowered into an expression record',
            span: sourceSpan(sourceFile, node),
            origin: 'source',
          },
        ],
      };
    }
    const emitDiagnostics = emitIntrinsicDiagnostics(node, module, emitIntrinsicKeys, sourceFile);
    if (emitDiagnostics.length > 0) {
      return { record: null, diagnostics: emitDiagnostics };
    }
    let rewroteEmit = false;
    const lowered = lowerExpressionText(sourceFile, node, {
      recipeReference: options.recipeReference,
      ...(emitIntrinsicKeys.size === 0
        ? {}
        : {
            rewriteCall: (call: ts.CallExpression) => {
              const rewritten = emitDispatchExpression(call, module);
              if (rewritten !== undefined) rewroteEmit = true;
              return rewritten;
            },
          }),
      ...(lowerOptions.asyncEvent === true ? { asyncEventRoot: asyncEventFunction(node) } : {}),
      ...(lowerOptions.propsRecord === undefined
        ? {}
        : {
            rewriteIdentifier: (identifier: ts.Identifier) =>
              identifier.pos < 0
                ? undefined
                : rewritePropsMemberRead(
                    module,
                    lowerOptions.propsRecord!,
                    identifier,
                    lowerOptions.propsMemberPaths,
                    lowerOptions.propsMemberDefaults,
                  ),
          }),
    });
    if (lowered.diagnostics.length > 0) {
      return { record: null, diagnostics: lowered.diagnostics };
    }
    // A1 is the authority for reads/captures/dependencies; never re-derive it.
    const rawResolved = filterResolution(
      module.resolveExpression(node, mode, lowerOptions.eventRoot),
      lowered.replacedJsxSpans,
    );
    const resolved =
      rewroteEmit && emitIntrinsicKeys.size > 0
        ? withoutIntrinsicReads(rawResolved, emitIntrinsicKeys)
        : rawResolved;
    if (resolved.diagnostics.length > 0) {
      return { record: null, diagnostics: resolved.diagnostics };
    }
    const table = lowerOptions.componentRegistry;
    const prefix =
      table === undefined
        ? ''
        : `({__proto__: null, ${table.map(([key, arm]) => `[${JSON.stringify(key)}]: ${arm}`).join(', ')}})[(`;
    const text = table === undefined ? lowered.text : `${prefix}${lowered.text})]`;
    const anchors =
      table === undefined
        ? lowered.anchors
        : lowered.anchors.map((anchor) => ({
            ...anchor,
            generatedStart: anchor.generatedStart + prefix.length,
          }));
    const segments = anchorsToSegments(anchors, text, sourceFile);
    const id: ExprId = `${module.moduleId}#expr${ordinal}`;
    ordinal += 1;
    const runtimeSignalReads =
      mode === 'inline' || mode === 'setup' || mode === 'per-entry'
        ? collectRuntimeSignalReads(node, module)
        : undefined;
    const record: LoweredExpressionRecord = {
      id,
      lowered: text,
      authoredSpan: sourceSpan(sourceFile, node),
      mode,
      reads: resolved.reads,
      captures: resolved.captures,
      dependencies: resolved.dependencies,
      ...(runtimeSignalReads === undefined ? {} : { runtimeSignalReads }),
      ...(ts.isArrowFunction(unwrapExpression(node)) ? { inlineArrow: true } : {}),
      ...(lowerOptions.asyncEvent === true ? { asyncEvent: true } : {}),
      ...(nativeDeclaration ? { declarationForm: 'function' } : {}),
      ...(rewroteEmit ? { usesHostElement: true } : {}),
      unresolvedReads: resolved.unresolvedReads,
      anchors,
      segments,
      provenance: {
        typescriptVersion: ts.version,
        transformerVersion: EXPRESSION_LOWERING_TRANSFORM_VERSION,
      },
    };
    records.push(record);
    byId.set(id, record);
    return { record, diagnostics: [] };
  };

  return {
    moduleId: module.moduleId,
    typescriptVersion: ts.version,
    transformerVersion: EXPRESSION_LOWERING_TRANSFORM_VERSION,
    get size(): number {
      return records.length;
    },
    get expressions(): readonly LoweredExpressionRecord[] {
      return records;
    },
    get(id: ExprId): LoweredExpressionRecord | undefined {
      return byId.get(id);
    },
    lower,
  };
}
