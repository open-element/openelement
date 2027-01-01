import ts from 'typescript';
import type { PropertyValueType } from '@openelement/protocol/part-program';
import type { CompiledField } from './analyze-module.ts';
import type { CompilerFail } from './compiler-diagnostics.ts';
import { resolvePropsTypeMembers, type PropsTypeModuleResolver } from './props-type.ts';

interface ServerPropsTypeFacts {
  readonly fields: CompiledField[];
  readonly promiseFields: ReadonlySet<string>;
}

/** The representation needed by the server sinks, never a runtime TypeScript check. */
function serverCarrier(type: ts.Type, checker: ts.TypeChecker): PropertyValueType | undefined {
  const constraint = boundedType(type, checker);
  if (constraint === undefined) return undefined;
  if (constraint !== type) return serverCarrier(constraint, checker);
  if (type.isUnion()) {
    const variants = type.types.filter(
      ({ flags }) => (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0,
    );
    const carriers = variants.map((variant) => serverCarrier(variant, checker));
    return carriers.every((carrier) => carrier === carriers[0]) ? carriers[0] : undefined;
  }
  if ((type.flags & ts.TypeFlags.StringLike) !== 0) return 'string';
  if ((type.flags & ts.TypeFlags.NumberLike) !== 0) return 'number';
  if ((type.flags & ts.TypeFlags.BooleanLike) !== 0) return 'boolean';
  if (checker.isArrayType(type) || checker.isTupleType(type)) return 'array';
  if ((type.flags & ts.TypeFlags.Object) !== 0 && type.getCallSignatures().length === 0)
    return 'object';
}

function boundedType(type: ts.Type, checker: ts.TypeChecker): ts.Type | undefined {
  if ((type.flags & ts.TypeFlags.TypeParameter) === 0) return type;
  return checker.getBaseConstraintOfType(type);
}

/** Read the same finite field model used by generated elements, with server sink families. */
export function projectServerProps(
  annotation: ts.TypeNode,
  project: PropsTypeModuleResolver,
  fail: CompilerFail,
): ServerPropsTypeFacts {
  const facts = project.withProjectNode?.(annotation, (_node, checker) => {
    const resolved = resolvePropsTypeMembers(
      annotation.getSourceFile(),
      annotation,
      project,
      'effective-types',
    );
    if ('reason' in resolved) fail(annotation, 'OEC9032', resolved.reason);
    const fields: CompiledField[] = [];
    const promiseFields = new Set<string>();
    for (const field of resolved.fields) {
      if (field.name === null || field.kind !== 'property') {
        fail(annotation, 'OEC9032', 'the server props type needs statically named properties');
      }
      if (field.name === 'children') {
        fields.push({ name: 'children', type: 'string' });
        continue;
      }
      const authored = field.effectiveType;
      const type = authored === undefined ? undefined : boundedType(authored, checker);
      const carrier = type === undefined ? undefined : serverCarrier(type, checker);
      if (carrier === undefined || type === undefined) {
        fail(
          annotation,
          'OEC9032',
          `the TypeScript project cannot determine a server runtime type for props member "${field.name}"`,
        );
      }
      const variants = type.isUnion() ? type.types : [type];
      if (
        variants.some(
          (variant) =>
            checker.getPropertyOfType(variant, 'then') !== undefined &&
            checker.getAwaitedType(variant) !== variant,
        )
      ) {
        promiseFields.add(field.name);
      }
      fields.push({ name: field.name, type: carrier });
    }
    return { fields, promiseFields };
  });
  return (
    facts ??
    fail(
      annotation,
      'OEC9032',
      'the server props annotation could not be matched to its TypeScript project',
    )
  );
}

/** Keep statically compiled generic calls on a checked, instantiated signature. */
export function genericServerCallProblem(
  node: ts.JsxOpeningLikeElement,
  checker: ts.TypeChecker,
  program: ts.Program,
): string | undefined {
  const signature = checker.getResolvedSignature(node);
  const explicit = (node.typeArguments?.length ?? 0) > 0;
  const generic = (signature?.declaration?.typeParameters?.length ?? 0) > 0;
  if (!explicit && !generic) return undefined;
  const source = node.getSourceFile();
  const start = node.getStart(source);
  const diagnostic = program
    .getSemanticDiagnostics(source)
    .find(
      (item) =>
        item.category === ts.DiagnosticCategory.Error &&
        item.start !== undefined &&
        item.start >= start &&
        item.start < node.end,
    );
  if (diagnostic !== undefined) {
    return (
      'the TypeScript project rejected this component signature: ' +
      ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')
    );
  }
  if (signature === undefined)
    return 'the TypeScript project could not resolve the component signature';
  const props = signature.getParameters()[0];
  if (props === undefined) return undefined;
  const instantiated = checker.getTypeOfSymbolAtLocation(props, node);
  const known = (type: ts.Type) =>
    (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) === 0;
  if (
    !known(instantiated) ||
    checker
      .getPropertiesOfType(instantiated)
      .some((field) => !known(checker.getTypeOfSymbolAtLocation(field, node)))
  )
    return 'the TypeScript project could not resolve the instantiated component props';
}

/** Read plain nested properties through the authored parameter's lexical identity. */
export function projectNestedPrimitiveText(
  expression: ts.Expression,
  parameter: ts.ParameterDeclaration,
  project: PropsTypeModuleResolver,
): boolean {
  if (
    !ts.isPropertyAccessExpression(expression) ||
    !ts.isPropertyAccessExpression(expression.expression)
  ) {
    return false;
  }
  return (
    project.withProjectNode?.(expression, (node, checker) => {
      let base = node;
      while (ts.isPropertyAccessExpression(base)) base = base.expression;
      if (!ts.isIdentifier(base)) return false;
      const binding = checker.getSymbolAtLocation(base)?.valueDeclaration;
      if (
        binding?.getSourceFile() !== node.getSourceFile() ||
        binding?.getStart() !== parameter.getStart()
      ) {
        return false;
      }
      const carrier = serverCarrier(checker.getTypeAtLocation(node), checker);
      return carrier === 'string' || carrier === 'number' || carrier === 'boolean';
    }) === true
  );
}
