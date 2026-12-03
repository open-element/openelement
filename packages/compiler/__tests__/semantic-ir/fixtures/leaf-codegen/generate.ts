/**
 * Compiler-private leaf-codegen prototype — NOT G1 evidence.
 *
 * Status: pre-M05 prototype. G1 is NOT claimed; M03 (expression erasure /
 * identity / source maps) and M04 (ownership / recipes / insertion sites) are
 * absent. Host-supplied `values` stand in for the missing expression frontend;
 * see `docs/architecture/compiler-ir-and-abi-boundary.md` for the full claim boundary.
 *
 * This module takes an M02 `IrComponent` and emits concrete DOM instructions —
 * not a serialized program for a generic interpreter: no `__partProgram`, no
 * JSON, no node-kind walker in the artifact.
 *
 * Supported shapes: intrinsic elements, fragments, static text, dynamic text,
 * static attributes, plain `attribute` / `boolean` / `property` channel
 * bindings, and one level of condition with a branch-local refresh closure
 * (nested conditions are refused). Deliberately out of scope (each refusal is a
 * coded diagnostic): component refs, lists, recipes/insertion sites, children
 * projection, `event`/`ref`/`key` bindings, dynamic `class`/`style`/`innerHTML`,
 * ownership/region identity, claim/SSR and source maps.
 *
 * Fail-closed policy (defense in depth — this generator re-checks its input and
 * never assumes a builder or validator already did):
 *
 * - security sinks come from the ONE canonical protocol policy
 *   (`@openelement/protocol/forbidden-sinks` and
 *   `@openelement/protocol/stream-frame-policy`): event-handler names,
 *   `innerHTML`/`srcdoc`, raw/stream-frame-forbidden tags, URL-carrying
 *   attributes, and prototype-pollution property names are refused before any
 *   emission. There is no value-level runtime screening in this prototype:
 *   URL-carrying values are screened only when they are static.
 * - authored expressions are parsed with the repository `typescript` package
 *   before being embedded verbatim: TypeScript/JSX-only syntax, assignments,
 *   updates, `await`/`yield` and unparsable sources are coded diagnostics.
 * - generated internal identifiers are `__oe_`-prefixed, and authored binding
 *   names that collide with that namespace (or are invalid strict-mode binding
 *   names) are refused.
 * - the assembled artifact is syntax-checked with `new Function(body)`; a
 *   failure becomes `OEIR_LEAF_INVALID_ARTIFACT` instead of flowing downstream.
 *
 * Compiler-private: nothing here is exported from a package entry point, and
 * `semantic-ir/` is excluded from the published compiler surface. No production
 * build path consumes it.
 */

import type { IrComponent } from '../../../../src/internal/compiler/semantic-ir/types.ts';
import type { EmitState, LeafCodegenResult } from './leaf-codegen-contract.ts';
import { destructuring, error } from './leaf-codegen-state.ts';
import { emitNode } from './leaf-codegen-nodes.ts';

/** Top-level helpers shared by every generated mount. Kept tiny on purpose. */
const ARTIFACT_HELPERS = [
  // The document reference lives in this top-level helper on purpose: an
  // authored host binding named `document` is destructured inside mount scope,
  // and any free `document` use there would be shadowed (or hit its TDZ).
  'function __oe_getDocument() {',
  '  return document;',
  '}',
  'function __oe_display(__oe_value) {',
  '  return __oe_value === null || __oe_value === undefined ? "" : String(__oe_value);',
  '}',
  'function __oe_setAttribute(__oe_element, __oe_name, __oe_value) {',
  '  if (__oe_value === null || __oe_value === undefined) {',
  '    __oe_element.removeAttribute(__oe_name);',
  '    return;',
  '  }',
  '  __oe_element.setAttribute(__oe_name, String(__oe_value));',
  '}',
  'function __oe_setBoolean(__oe_element, __oe_name, __oe_value) {',
  '  if (__oe_value) __oe_element.setAttribute(__oe_name, "");',
  '  else __oe_element.removeAttribute(__oe_name);',
  '}',
  'function __oe_requireValues(__oe_values, __oe_required) {',
  '  if (__oe_values === null || typeof __oe_values !== "object") {',
  '    throw new Error("OEIR_LEAF_INVALID_VALUES: the mount/update argument must be a non-null object");',
  '  }',
  '  for (const __oe_name of __oe_required) {',
  '    if (!(__oe_name in __oe_values)) {',
  '      throw new Error("OEIR_LEAF_MISSING_VALUE: " + __oe_name);',
  '    }',
  '  }',
  '}',
].join('\n');

/** Emit a leaf recipe for one M02 component. */
export function generateLeafRecipe(component: IrComponent): LeafCodegenResult {
  const state: EmitState = {
    mountLines: [],
    renderLines: [],
    disposeLines: [],
    helpers: [],
    topLevelVars: [],
    mountBindings: new Set(),
    renderBindings: new Set(),
    requiredValues: new Set(),
    trackedTextIds: [],
    snapshotTextIds: [],
    diagnostics: [],
    counter: { value: 0 },
    topLevelSink: null,
    allowCondition: true,
  };

  if (component.roots.length === 0) {
    return {
      recipe: null,
      diagnostics: [
        error('OEIR_LEAF_EMPTY_OUTPUT', 'component has no roots to mount', component.span),
      ],
    };
  }
  for (const root of component.roots) emitNode(root, '__oe_host', state, true);

  if (state.diagnostics.length > 0) {
    return { recipe: null, diagnostics: state.diagnostics };
  }

  const requiredValues = [...state.requiredValues].sort();
  const lines = [
    ARTIFACT_HELPERS,
    '',
    // The required-binding name list is a compile-time fact of this recipe, so
    // it is emitted once at module scope instead of being re-allocated inside
    // every mount call; mount and update share the one array (pay at compile
    // time, not at runtime).
    `const __oe_required = ${JSON.stringify(requiredValues)};`,
    '',
    'function mount(__oe_host, __oe_values) {',
    '  __oe_requireValues(__oe_values, __oe_required);',
    '  let __oe_current = __oe_values;',
    '  let __oe_disposed = false;',
    ...destructuring(state.mountBindings).map((line) => `  ${line}`),
    ...state.mountLines.map((line) => `  ${line.trimStart()}`),
    ...state.helpers,
    '  function __oe_renderDynamic() {',
    ...destructuring(state.renderBindings).map((line) => `    ${line}`),
    ...state.renderLines.map((line) => `    ${line.trimStart()}`),
    '  }',
    '  __oe_renderDynamic();',
    '  function __oe_update(__oe_values) {',
    '    if (__oe_disposed) return;',
    '    __oe_requireValues(__oe_values, __oe_required);',
    '    __oe_current = __oe_values;',
    '    __oe_renderDynamic();',
    '  }',
    '  function __oe_dispose() {',
    '    if (__oe_disposed) return;',
    '    __oe_disposed = true;',
    ...state.disposeLines.map((line) => `    ${line.trimStart()}`),
    ...state.topLevelVars.map((variable) => `    __oe_host.removeChild(${variable});`),
    '  }',
    '  return { update: __oe_update, dispose: __oe_dispose };',
    '}',
  ];
  const body = lines.join('\n');
  const header = '// <generated by openElement semantic-ir leaf-codegen; do not edit>\n';

  // Artifact self-check: a generator bug becomes a coded diagnostic here instead
  // of a host-language SyntaxError in the browser/consumer. `new Function` only
  // compiles — nothing is executed.
  try {
    new Function(body);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return {
      recipe: null,
      diagnostics: [
        error(
          'OEIR_LEAF_INVALID_ARTIFACT',
          `generated artifact failed its syntax self-check: ${detail}`,
          component.span,
        ),
      ],
    };
  }

  return {
    recipe: {
      body,
      module: `${header}${body.replace(/^function mount\(/m, 'export function mount(')}`,
      trackedTextIds: state.trackedTextIds,
      snapshotTextIds: state.snapshotTextIds,
      requiredValues,
    },
    diagnostics: [],
  };
}
export type { LeafCodegenResult, LeafRecipe } from './leaf-codegen-contract.ts';
