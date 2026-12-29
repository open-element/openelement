/**
 * The authored props TYPE walk: which declared property rows the typed props
 * parameter actually proves.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1). The sidecar table states
 * what the element declares; this module decides whether the authored props
 * interface/type proves each row's value shape, so admission can cross-check the
 * two and refuse a row the component cannot actually receive.
 *
 * Alpha19 file-size lane: the value-type grammar each proven member may carry
 * moved verbatim to the sibling `properties-value-types.ts`; this module owns the
 * row walk and every refusal, and records which proven members carry an authored
 * STRING parameter default (the `parameterDefault` member fact that
 * `properties-admission.ts` writes as the row's carrier spelling). The carrier
 * contract itself has ONE owner, `hasParameterDefault` in the element package's
 * `descriptor-properties.ts`; this module only writes to it.
 */

import ts from 'typescript';
import { authoredPropsType } from '../../semantic-core/parse-module.ts';
import {
  effectivePrimitiveType,
  resolvePropsTypeMembers,
  type PropsTypeModuleResolver,
} from '../../semantic-core/props-type.ts';
import {
  classifyPropsParameter,
  propsBindingPropertyName,
} from '../../semantic-core/props-parameter.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { ISLAND_PROPERTY_NAME } from '@openelement/protocol/island';
import type { IrDiagnostic } from '../types.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from './contract.ts';
import { propertyDiagnostic } from './site-syntax.ts';
import { resolveValueMemberType, type TypedPropsMember } from './properties-value-types.ts';

/**
 * The STATIC value of an authored parameter default. `classifyPropsParameter`
 * has already refused every non-static initializer, so a `undefined` answer here
 * is a defensive fail-closed rather than a reachable case.
 */
function staticDefaultValue(node: ts.Expression): string | number | boolean | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

export type TypedPropsRead =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'read';
      readonly parameter: ts.ParameterDeclaration;
      readonly members: readonly TypedPropsMember[];
    }
  | { readonly kind: 'refused'; readonly diagnostic: IrDiagnostic };

/** Cross-check typed props against the component's admitted parameter bindings. */
export function readTypedProps(
  sourceFile: ts.SourceFile,
  node: ts.FunctionLikeDeclaration,
  resolveTypeModule?: PropsTypeModuleResolver,
): TypedPropsRead {
  const parameter = node.parameters[0];
  if (parameter === undefined) return { kind: 'none' };
  // A18-06 / #1820: a DESTRUCTURED parameter lowers onto the same named props
  // record, so the typed-member cross-check below is unchanged — only the
  // pattern's own member names are validated against the member list.
  const parameterShape = classifyPropsParameter(parameter);
  if (parameterShape.kind === 'refused') {
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        sourceFile,
        parameterShape.node,
        parameterShape.message,
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const annotation = authoredPropsType(parameter);
  if (annotation === undefined) {
    const label = ts.isIdentifier(parameter.name) ? parameter.name.text : 'props';
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        sourceFile,
        parameter,
        `the root component's props parameter "${label}" has no type annotation; ` +
          'declare its primitive members inline (`props: { label: string }` in TSX or ' +
          '`@param {{ label: string }} props` in JSX) so the sidecar ' +
          'property table can be cross-checked',
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const resolved = resolvePropsTypeMembers(
    sourceFile,
    annotation,
    resolveTypeModule,
    'field-shape',
  );
  if ('reason' in resolved) {
    return {
      kind: 'refused',
      diagnostic: propertyDiagnostic(
        (resolved.node ?? annotation).getSourceFile(),
        resolved.node ?? annotation,
        resolved.reason,
        GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
      ),
    };
  }
  const destructuredPattern = ts.isObjectBindingPattern(parameter.name) ? parameter.name : null;
  const defaults = new Map(
    (destructuredPattern?.elements ?? []).flatMap((binding) => {
      const name = propsBindingPropertyName(binding);
      return binding.initializer !== undefined && name !== null
        ? [[name, binding.initializer] as const]
        : [];
    }),
  );
  const members: TypedPropsMember[] = [];
  const seen = new Set<string>();
  for (const field of resolved.fields) {
    const member = field.node;
    const declarationFile = member.getSourceFile();
    if (field.kind !== 'property') {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          member,
          'the props type must contain only primitive property signatures; ' +
            `"${member.getText(declarationFile)}" is not one`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    const name = field.name;
    if (name === null || !ISLAND_PROPERTY_NAME.test(name)) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props member "${field.nameNode.getText(declarationFile)}" is not an identifier the ` +
            'generated props record can expose',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    const sinkReason = forbiddenSinkReason('prop', name);
    if (sinkReason !== null) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props member "${name}" is not an admissible property name: ${sinkReason}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (seen.has(name)) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          declarationFile,
          field.nameNode,
          `the props type declares "${name}" more than once`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    seen.add(name);
    const parameterDefault = defaults.get(name);
    const primitive = effectivePrimitiveType(field.effectiveType, field.optional);
    const typeNode = field.typeNode;
    const resolvedType =
      primitive !== undefined
        ? { kind: 'primitive' as const, type: primitive }
        : typeNode !== undefined
          ? resolveValueMemberType(typeNode.getSourceFile(), typeNode)
          : {
              reason: 'the project could not prove a primitive or supported property-only carrier',
              node: field.nameNode,
            };
    if ('reason' in resolvedType) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          resolvedType.node.getSourceFile(),
          resolvedType.node,
          `the props member "${name}" is not admitted: ${resolvedType.reason}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    // A19-01: an authored parameter default must agree with the member type. The
    // value travels to the descriptor row when the sidecar declares no default,
    // so a mismatched literal would be refused by the shell at class creation.
    const parameterDefaultValue =
      parameterDefault === undefined ? undefined : staticDefaultValue(parameterDefault);
    if (parameterDefault !== undefined && parameterDefaultValue === undefined) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault,
          'a default value in the props parameter must be a static string, number or boolean ' +
            'literal; a computed default value is not carried by the generated props contract',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (parameterDefaultValue !== undefined && typeof parameterDefaultValue !== resolvedType.type) {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault!,
          `the parameter default for "${name}" must be a ${resolvedType.type} literal to match ` +
            `the typed member, got ${typeof parameterDefaultValue}`,
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    if (parameterDefault !== undefined && resolvedType.kind !== 'primitive') {
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          parameterDefault,
          `the parameter default for "${name}" is only carried by a primitive props member; ` +
            'a property-only non-primitive member takes its default from the sidecar table',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
    members.push({
      name,
      kind: resolvedType.kind,
      type: resolvedType.type,
      node: member,
      ...(field.optional ? { optional: true as const } : {}),
      // Only the STRING carrier preserves a missing value at runtime
      // (`hasParameterDefault`); a number/boolean parameter default travels as
      // the row's declared value instead.
      ...(parameterDefault !== undefined && resolvedType.type === 'string'
        ? { parameterDefault: true as const }
        : {}),
      ...(parameterDefaultValue === undefined ? {} : { parameterDefaultValue }),
    });
  }
  if (destructuredPattern !== null) {
    // Every destructured member must name a typed member: a typo would lower to
    // `props.<unknown>` and silently read `undefined`.
    const memberNames = new Set(members.map((member) => member.name));
    for (const element of destructuredPattern.elements) {
      if (element.dotDotDotToken !== undefined) continue;
      const propName = propsBindingPropertyName(element);
      if (propName !== null && memberNames.has(propName)) continue;
      return {
        kind: 'refused',
        diagnostic: propertyDiagnostic(
          sourceFile,
          element,
          `the destructured member "${propName ?? element.name.getText(sourceFile)}" is not a typed props member; the pattern may ` +
            'destructure only members the sidecar table also declares',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
        ),
      };
    }
  }
  return { kind: 'read', parameter, members };
}
