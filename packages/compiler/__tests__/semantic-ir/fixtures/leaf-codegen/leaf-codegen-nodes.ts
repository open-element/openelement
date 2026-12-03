/**
 * The prototype's node walk: intrinsic elements, text, dynamic text and the one
 * admitted condition with its branch-local refresh closure.
 *
 * Split out of `generate.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type {
  IrCondition,
  IrElement,
  IrNode,
  IrText,
} from '../../../../src/internal/compiler/semantic-ir/types.ts';
import type { EmitState } from './leaf-codegen-contract.ts';
import { appendStmt, destructuring, error, nextVar } from './leaf-codegen-state.ts';
import { checkExpression } from './leaf-codegen-safety.ts';
import { collectBindings } from './leaf-codegen-state.ts';
import { FORBIDDEN_TAGS, TAG_PATTERN } from './leaf-codegen-contract.ts';
import { emitAttributes } from './leaf-codegen-attributes.ts';

function emitElement(
  element: IrElement,
  parentVar: string,
  state: EmitState,
  topLevel: boolean,
): void {
  if (!TAG_PATTERN.test(element.tag)) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_INVALID_TAG',
        `tag '${element.tag}' is not an intrinsic element name`,
        element.span,
      ),
    );
    return;
  }
  // Raw-text and stream-frame-forbidden tags are rejected from the ONE canonical
  // stream-frame policy; `script`/`style` would otherwise execute/apply raw
  // authored text, and iframe/object/embed/base/meta/link are navigation sinks.
  if (FORBIDDEN_TAGS.has(element.tag.toLowerCase())) {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_UNSAFE_TAG',
        `<${element.tag}> is a canonical forbidden/raw-text tag; it is refused instead of ` +
          'emitted into the artifact',
        element.span,
      ),
    );
    return;
  }
  const variable = nextVar(state, '__oe_e');
  state.mountLines.push(
    `    const ${variable} = __oe_getDocument().createElement(${JSON.stringify(element.tag)});`,
  );
  emitAttributes(element.attributes, variable, state);
  state.mountLines.push(`    ${appendStmt(state, parentVar, variable, topLevel)}`);
  if (topLevel) state.topLevelVars.push(variable);
  for (const child of element.children) emitNode(child, variable, state, false);
}

function emitText(text: IrText, parentVar: string, state: EmitState, topLevel: boolean): void {
  const variable = nextVar(state, '__oe_t');
  state.mountLines.push(
    `    const ${variable} = __oe_getDocument().createTextNode(${JSON.stringify(text.value)});`,
  );
  state.mountLines.push(`    ${appendStmt(state, parentVar, variable, topLevel)}`);
  if (topLevel) state.topLevelVars.push(variable);
}

function emitDynamicText(
  node: Extract<IrNode, { kind: 'dynamic-text' }>,
  parentVar: string,
  state: EmitState,
  topLevel: boolean,
): void {
  const expression = checkExpression(node.expression.source, node.span, state);
  const bindings = node.tracked ? state.renderBindings : state.mountBindings;
  collectBindings(node.expression.reads, bindings, node.span, state);

  const variable = nextVar(state, '__oe_t');
  state.mountLines.push(`    const ${variable} = __oe_getDocument().createTextNode("");`);
  state.mountLines.push(`    ${appendStmt(state, parentVar, variable, topLevel)}`);
  if (topLevel) state.topLevelVars.push(variable);

  // `__oe_display` mirrors the production `displayValue`: null/undefined render
  // as the empty string instead of the literal "undefined".
  const assignment = `${variable}.nodeValue = __oe_display((${expression}));`;
  if (node.tracked) {
    state.renderLines.push(assignment);
    state.trackedTextIds.push(node.id);
  } else {
    state.mountLines.push(`    ${assignment}`);
    state.snapshotTextIds.push(node.id);
  }
}

function branchState(parent: EmitState): EmitState {
  return {
    mountLines: [],
    renderLines: [],
    disposeLines: [],
    helpers: parent.helpers,
    topLevelVars: [],
    mountBindings: new Set(),
    renderBindings: new Set(),
    requiredValues: parent.requiredValues,
    // Branch text ids belong to the same recipe.
    trackedTextIds: parent.trackedTextIds,
    snapshotTextIds: parent.snapshotTextIds,
    diagnostics: parent.diagnostics,
    counter: parent.counter,
    topLevelSink: '__oe_nodes',
    allowCondition: false,
  };
}

function indentLines(lines: readonly string[], indent: string): string[] {
  return lines.map((line) => `${indent}${line.trimStart()}`);
}

function emitCondition(node: IrCondition, parentVar: string, state: EmitState): void {
  const test = checkExpression(node.test.source, node.test.span, state);
  // Snapshot conditions are ambiguous with host-driven updates (the audit's
  // P2-05): a local is "evaluated once where it appears", so it cannot drive a
  // branch that this slice re-selects on every update. Fail closed instead.
  if (node.test.kind === 'local') {
    state.diagnostics.push(
      error(
        'OEIR_LEAF_SNAPSHOT_CONDITION',
        `condition test '${node.test.source}' is a local snapshot expression; this slice only ` +
          'selects branches from tracked/computed/literal tests',
        node.test.span,
      ),
    );
    return;
  }
  const testBindings = new Set<string>();
  collectBindings(node.test.reads, testBindings, node.test.span, state);

  const prefix = nextVar(state, '__oe_c');
  const anchor = `${prefix}_anchor`;
  const branchVar = `${prefix}_branch`;
  const nodesVar = `${prefix}_nodes`;
  const refreshVar = `${prefix}_refresh`;
  const buildFn = `${prefix}_build`;
  const selectFn = `${prefix}_select`;

  const consequent = branchState(state);
  for (const child of node.consequent) emitNode(child, parentVar, consequent, true);
  const alternate = branchState(state);
  if (node.alternate !== null) {
    for (const child of node.alternate) emitNode(child, parentVar, alternate, true);
  }

  state.mountLines.push(`    const ${anchor} = __oe_getDocument().createTextNode("");`);
  state.mountLines.push(`    ${parentVar}.appendChild(${anchor});`);
  state.mountLines.push(`    let ${branchVar} = null;`);
  state.mountLines.push(`    let ${nodesVar} = [];`);
  state.mountLines.push(`    let ${refreshVar} = function () {};`);

  // Each branch builder returns both its DOM nodes and a refresh closure over
  // its own tracked values. `__oe_current` is a mount-scope `let`, so both
  // closures see the newest values after `update`.
  const branchLines = (branch: EmitState): string[] => [
    ...indentLines(destructuring(branch.mountBindings), '      '),
    ...indentLines(branch.mountLines, '      '),
    '      __oe_refresh = function () {',
    ...indentLines(destructuring(branch.renderBindings), '        '),
    ...indentLines(branch.renderLines, '        '),
    '      };',
  ];

  const build = [
    `  function ${buildFn}(__oe_name) {`,
    '    const __oe_nodes = [];',
    '    let __oe_refresh = function () {};',
    '    if (__oe_name === "c") {',
    ...branchLines(consequent),
    '    } else {',
    ...branchLines(alternate),
    '    }',
    '    return { nodes: __oe_nodes, refresh: __oe_refresh };',
    '  }',
  ].join('\n');
  const select = [
    `  function ${selectFn}() {`,
    ...destructuring(testBindings).map((line) => `    ${line}`),
    `    const __oe_wanted = (${test}) ? "c" : "a";`,
    `    if (__oe_wanted !== ${branchVar}) {`,
    `      for (const __oe_node of ${nodesVar}) ${parentVar}.removeChild(__oe_node);`,
    `      const __oe_built = ${buildFn}(__oe_wanted);`,
    `      ${nodesVar} = __oe_built.nodes;`,
    `      ${refreshVar} = __oe_built.refresh;`,
    `      for (const __oe_node of ${nodesVar}) ${parentVar}.insertBefore(__oe_node, ${anchor});`,
    `      ${branchVar} = __oe_wanted;`,
    '    }',
    '  }',
  ].join('\n');
  state.helpers.push(build, select);

  // Select first (it may swap the active branch), then refresh whatever branch
  // is active now. Both run inside renderDynamic for every update.
  state.renderLines.push(`${selectFn}();`, `${refreshVar}();`);
  state.disposeLines.push(
    `for (const __oe_node of ${nodesVar}) ${parentVar}.removeChild(__oe_node);`,
    `${parentVar}.removeChild(${anchor});`,
  );
}

export function emitNode(
  node: IrNode,
  parentVar: string,
  state: EmitState,
  topLevel: boolean,
): void {
  switch (node.kind) {
    case 'element':
      emitElement(node, parentVar, state, topLevel);
      return;
    case 'fragment':
      for (const child of node.children) emitNode(child, parentVar, state, topLevel);
      return;
    case 'text':
      emitText(node, parentVar, state, topLevel);
      return;
    case 'dynamic-text':
      emitDynamicText(node, parentVar, state, topLevel);
      return;
    case 'condition':
      if (!state.allowCondition) {
        state.diagnostics.push(
          error(
            'OEIR_LEAF_NESTED_CONDITION',
            'a nested condition inside a condition branch is not generated by this slice',
            node.span,
          ),
        );
        return;
      }
      emitCondition(node, parentVar, state);
      return;
    default:
      state.diagnostics.push(
        error(
          'OEIR_LEAF_UNSUPPORTED_NODE',
          `node kind '${node.kind}' is not generated by this slice`,
          node.span,
        ),
      );
  }
}
