/**
 * Declared-property admission: the sidecar table crossed with the typed props
 * proof.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1). This module owns the
 * reserved-name rule, the platform property row it emits and the fail-closed
 * refusals for a declaration the props type does not prove.
 */

import type { PropsTypeModuleResolver } from '../../semantic-core/props-type.ts';
import ts from 'typescript';
import type { IrDiagnostic } from '../types.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedElementPlatformProperty,
  type GeneratedElementPrimitiveType,
} from './contract.ts';
import type { IslandPropertyDeclaration } from './island-property-table.ts';
import { readTypedProps } from './properties-typed.ts';
import { propertyDiagnostic } from './site-syntax.ts';

/**
 * Property names that would replace platform/lifecycle surface on the element
 * prototype. The shell owns this list (`generated-element/shell.ts`
 * `RESERVED_PROPERTY_NAMES`) and refuses a descriptor that names one; the
 * compiler lane refuses earlier so the author gets a source-located build
 * error. The copy is a fast-fail SUBSET: the properties suite asserts every
 * name here is refused by the shell too (an over-refusal is the drift that
 * matters); a new shell-reserved name this list misses still fails closed at
 * class creation, so no unguarded silent failure exists.
 */
export const RESERVED_GENERATED_ELEMENT_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'constructor',
  'connectedCallback',
  'disconnectedCallback',
  'attributeChangedCallback',
  'adoptedCallback',
  'observedAttributes',
  'dispose',
  'formAssociatedCallback',
  'formResetCallback',
  'formStateRestoreCallback',
  'formDisabledCallback',
]);

/** The type's zero value, matching the shell's `normalizeProperty` default. */
function zeroPropertyValue(type: GeneratedElementPrimitiveType): string | number | boolean {
  if (type === 'boolean') return false;
  if (type === 'number') return 0;
  return '';
}

type GeneratedElementPropertiesAdmission =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'admitted';
      readonly properties: readonly GeneratedElementPlatformProperty[];
    }
  | { readonly kind: 'refused'; readonly diagnostics: readonly IrDiagnostic[] };

/**
 * Cross-check the sidecar declaration against the typed props parameter and
 * resolve the descriptor rows.
 *
 * `none` means the sidecar declares no `properties` table at all: the M09-1a
 * behavior stands (a props parameter is refused by the later gate). A declared
 * table is a contract in BOTH directions — every typed member needs an entry
 * (so the shell's props record exposes it with a declared type/default) and
 * every entry needs a typed member (so a typo or a stale entry cannot silently
 * produce an attribute nobody reads). Nothing is inferred silently in either
 * direction; `properties: {}` with a type-literal `{}` parameter is the one
 * empty-match shape and emits `properties: []`.
 */
export function admitGeneratedElementProperties(
  sourceFile: ts.SourceFile,
  node: ts.FunctionLikeDeclaration,
  declared: readonly IslandPropertyDeclaration[] | undefined,
  resolveTypeModule?: PropsTypeModuleResolver,
): GeneratedElementPropertiesAdmission {
  if (declared === undefined) return { kind: 'none' };
  const typed = readTypedProps(sourceFile, node, resolveTypeModule);
  if (typed.kind === 'refused') return { kind: 'refused', diagnostics: [typed.diagnostic] };
  if (typed.kind === 'none') {
    if (declared.length === 0) return { kind: 'admitted', properties: [] };
    return {
      kind: 'refused',
      diagnostics: [
        propertyDiagnostic(
          sourceFile,
          node,
          'the openElement sidecar declares properties, but the root component takes no props ' +
            'parameter; add `props` with the same primitive members',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_MISMATCH,
        ),
      ],
    };
  }
  const declaredNames = new Set(declared.map((entry) => entry.name));
  const typedNames = new Set(typed.members.map((member) => member.name));
  const missing = typed.members
    .filter((member) => !declaredNames.has(member.name))
    .map((member) => member.name);
  const extra = declared.filter((entry) => !typedNames.has(entry.name)).map((entry) => entry.name);
  if (missing.length > 0 || extra.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) {
      parts.push(
        `typed member(s) without a sidecar entry: ${missing.map((n) => `"${n}"`).join(', ')}`,
      );
    }
    if (extra.length > 0) {
      parts.push(
        `sidecar entry(ies) without a typed member: ${extra.map((n) => `"${n}"`).join(', ')}`,
      );
    }
    return {
      kind: 'refused',
      diagnostics: [
        propertyDiagnostic(
          sourceFile,
          typed.parameter,
          'the openElement properties table and the typed props parameter disagree — ' +
            parts.join('; ') +
            '. Every declared attribute must have a typed member that reads it, and every typed ' +
            'primitive member must be declared so the element exposes it.',
          GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_MISMATCH,
        ),
      ],
    };
  }
  const byName = new Map(typed.members.map((member) => [member.name, member]));
  const properties: GeneratedElementPlatformProperty[] = [];
  for (const declaration of declared) {
    const member = byName.get(declaration.name)!;
    if (RESERVED_GENERATED_ELEMENT_PROPERTY_NAMES.has(declaration.name)) {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the property name "${declaration.name}" collides with the element lifecycle ` +
              'surface; rename the props member and its sidecar entry',
          ),
        ],
      };
    }
    if (member.kind === 'primitive') {
      // An omitted sidecar `default` means the type zero value — never an
      // "undefined" property channel: the resolved value is what the emitted
      // row spells, and the shell's props record always exposes a value.
      const literalDefault =
        declaration.default !== undefined && declaration.default.kind === 'literal'
          ? declaration.default.value
          : undefined;
      const declaredDefault =
        typeof literalDefault === 'string' ||
        typeof literalDefault === 'number' ||
        typeof literalDefault === 'boolean'
          ? literalDefault
          : undefined;
      // A19-01: an AUTHORED parameter default (`{ label = 0 }`) is the value the
      // element starts from when the sidecar declares none — without this the
      // shell's implicit type zero would shadow it and the author's default
      // would never apply.
      const defaultValue =
        declaredDefault ??
        member.parameterDefaultValue ??
        zeroPropertyValue(member.type as GeneratedElementPrimitiveType);
      if (declaration.default !== undefined && declaredDefault === undefined) {
        return {
          kind: 'refused',
          diagnostics: [
            propertyDiagnostic(
              sourceFile,
              declaration.node,
              declaration.default.kind === 'trustedHtml'
                ? `the primitive property "${declaration.name}" cannot default to trustedHtml(...)`
                : `the property "${declaration.name}" default must be a static ${member.type} ` +
                    'literal to match the typed member; array/object defaults belong to ' +
                    'property-only non-primitive members',
            ),
          ],
        };
      }
      if (typeof defaultValue !== member.type) {
        return {
          kind: 'refused',
          diagnostics: [
            propertyDiagnostic(
              sourceFile,
              declaration.node,
              `the property "${declaration.name}" default must be a ${member.type} literal to ` +
                `match the typed member, got ${typeof defaultValue}`,
            ),
          ],
        };
      }
      // A19-01: an OPTIONAL member with no default anywhere must read `undefined`
      // until supplied — that is what `label?: string` promises the author. The
      // shell's only missing-preserving carrier is the STRING parameter-default
      // row (`hasParameterDefault`); a number/boolean row can only start from its
      // type zero, which would silently make the author's `undefined` branch
      // dead code. Refuse that shape instead of compiling a lie.
      const missingOptional =
        member.optional === true &&
        declaredDefault === undefined &&
        member.parameterDefault !== true &&
        member.parameterDefaultValue === undefined;
      if (missingOptional && member.type !== 'string') {
        return {
          kind: 'refused',
          diagnostics: [
            propertyDiagnostic(
              sourceFile,
              declaration.node,
              `the props member "${declaration.name}" is optional and has no default, but the ` +
                `generated element cannot preserve a missing ${member.type}: the runtime's ` +
                'missing-value carrier is string-only. Give the member a sidecar default, an ' +
                'authored parameter default, or declare it required.',
              GENERATED_ELEMENT_DIAGNOSTIC.PROPS_TYPE_UNSUPPORTED,
            ),
          ],
        };
      }
      const preservesMissing =
        declaredDefault === undefined && (member.parameterDefault === true || missingOptional);
      properties.push({
        name: declaration.name,
        attribute: declaration.attribute,
        type: member.type,
        reflect: declaration.reflect,
        ...(preservesMissing ? { parameterDefault: true } : { default: defaultValue }),
      });
      continue;
    }

    // ── property-only non-primitive rows ───────────────────────────────────
    if (!declaration.attributeExplicit || declaration.attribute !== null) {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the non-primitive property "${declaration.name}" must declare attribute: false ` +
              'explicitly: no attribute or JSON wire carries it',
            GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
          ),
        ],
      };
    }
    if (declaration.reflect) {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the non-primitive property "${declaration.name}" cannot reflect: it has no ` +
              'attribute channel',
            GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
          ),
        ],
      };
    }
    if (declaration.default === undefined) {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the non-primitive property "${declaration.name}" requires an explicit literal ` +
              'default (array/object literal graph or trustedHtml(<literal string>))',
            GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
          ),
        ],
      };
    }
    if (member.kind === 'trustedHtml') {
      if (declaration.default.kind !== 'trustedHtml') {
        return {
          kind: 'refused',
          diagnostics: [
            propertyDiagnostic(
              sourceFile,
              declaration.node,
              `the trustedHtml property "${declaration.name}" must default to the canonical ` +
                'trustedHtml(<literal string>) value',
              GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
            ),
          ],
        };
      }
      properties.push({
        name: declaration.name,
        attribute: null,
        type: member.type,
        reflect: false,
        default: declaration.default.html,
      });
      continue;
    }
    if (declaration.default.kind !== 'literal') {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the ${member.kind} property "${declaration.name}" cannot default to trustedHtml(...)`,
            GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
          ),
        ],
      };
    }
    const graph = declaration.default.value;
    const shapeOk =
      member.kind === 'array'
        ? Array.isArray(graph)
        : typeof graph === 'object' && graph !== null && !Array.isArray(graph);
    if (!shapeOk) {
      return {
        kind: 'refused',
        diagnostics: [
          propertyDiagnostic(
            sourceFile,
            declaration.node,
            `the ${member.kind} property "${declaration.name}" default must be a recursively ` +
              `literal ${member.kind === 'array' ? 'array' : 'object'} graph`,
            GENERATED_ELEMENT_DIAGNOSTIC.PROPERTY_INVALID,
          ),
        ],
      };
    }
    properties.push({
      name: declaration.name,
      attribute: null,
      type: member.type,
      reflect: false,
      defaultGraph: graph,
    });
  }
  return { kind: 'admitted', properties };
}
