/**
 * The module's mount graph: component and recipe insertion edges, the
 * conservative children-projection edges, SVG reachability and cycle refusal.
 */

import type {
  FunctionModelComponent,
  FunctionModelModule,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { IrDiagnostic } from '../types.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import {
  type ChildrenProjectionEdge,
  collectChildrenProjectionEdges,
} from './instance-retention.ts';
import { componentProjectsChildren } from './structure-emission-view.ts';

/**
 * One directed mount edge in the module's mount graph: a component instance or
 * a reusable-JSX recipe instance can call another mount at instance time. Nodes
 * are addressed by keys: `c:<Component>` for a component chunk and
 * `r:<Component>:<recipeId>` for a recipe of that component.
 */
interface MountEdge {
  readonly to: string;
  readonly span: SourceSpan;
}

/** Collect every mount edge under one node tree, in authored order. */
function collectMountEdges(
  component: FunctionModelComponent,
  nodes: readonly FunctionModelNode[],
  edges: MountEdge[],
  facts: { inherited: Set<string>; usesRegistry: boolean },
  underSvg = false,
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case 'component-ref':
        if (underSvg) facts.inherited.add(`c:${node.name}`);
        edges.push({ to: `c:${node.name}`, span: node.span });
        break;
      case 'insertion-site':
        if (underSvg) facts.inherited.add(`r:${component.name}:${node.recipeId}`);
        edges.push({ to: `r:${component.name}:${node.recipeId}`, span: node.span });
        break;
      case 'element':
      case 'fragment':
        if (node.kind === 'element' && node.tag.includes('-')) facts.usesRegistry = true;
        collectMountEdges(
          component,
          node.children,
          edges,
          facts,
          underSvg || (node.kind === 'element' && node.tag === 'svg'),
        );
        break;
      case 'condition':
        collectMountEdges(component, node.consequent, edges, facts, underSvg);
        if (node.alternate !== null)
          collectMountEdges(component, node.alternate, edges, facts, underSvg);
        break;
      case 'list':
        collectMountEdges(component, node.template, edges, facts, underSvg);
        break;
      default:
        // text / dynamic-text carry no mount edges. A children projection is
        // also not an edge here: the child mount does not know statically which
        // reference site supplied its recipe, so `analyzeMountGraph` adds that
        // (conservative) projection edge separately (M06b2a).
        break;
    }
  }
}

/**
 * Fail closed on mount cycles (M06b1a-2 extends the M06b1a-1 component-cycle
 * DFS): a component reference and a reusable-JSX recipe both mount another
 * mount at instance time, so a cycle would emit self-recursive mounts (unbounded
 * recursion). Recipe targets are walked because a recipe can mount a component,
 * and recipe bodies can insert another recipe. Children recipes (M06b2a) are
 * component recipes too, so their target edges are already in the graph; the
 * projection edge from the child component to the recipe is added conservatively
 * (see the children-projection pass below) because only the runtime instance
 * knows which reference site supplied its `props.children`. The first cycle in
 * authored order is reported with its path and the closing edge's span; a cycle
 * that passes through a recipe node gets `OEIR_LEAF_RECIPE_CYCLE`, a pure
 * component-reference cycle keeps `OEIR_LEAF_COMPONENT_CYCLE`.
 */
export function analyzeMountGraph(
  module: FunctionModelModule,
  recipeModule = false,
): {
  cycle: IrDiagnostic | null;
  inheritedNamespace: ReadonlySet<string>;
  usesRegistry: boolean;
} {
  const inherited = new Set<string>();
  const facts = { inherited, usesRegistry: false };
  const edges = new Map<string, MountEdge[]>();
  const labels = new Map<string, string>();
  const addNode = (key: string, label: string, collected: MountEdge[]): void => {
    labels.set(key, label);
    edges.set(key, collected);
  };
  for (const component of module.components) {
    if (recipeModule) inherited.add(`c:${component.name}`);
    const componentEdges: MountEdge[] = [];
    collectMountEdges(component, component.roots, componentEdges, facts);
    addNode(`c:${component.name}`, component.name, componentEdges);
    for (const recipe of component.recipes) {
      const recipeEdges: MountEdge[] = [];
      collectMountEdges(component, [recipe.target], recipeEdges, facts);
      addNode(`r:${component.name}:${recipe.id}`, `${component.name}${recipe.id}`, recipeEdges);
    }
  }
  // A component can pass its caller's namespace straight through another
  // reference. Set iteration includes newly discovered targets, even when
  // the declaration order is reversed. No extra walk for HTML-only modules.
  for (const name of inherited) {
    for (const edge of edges.get(name) ?? []) inherited.add(edge.to);
  }
  // Children-projection edges (M06b2a): a component that projects
  // `props.children` mounts the recipe supplied by whichever reference site
  // created its instance; the instance cannot know that statically, so every
  // `<Child>…</Child>` site whose `<Child>` projects children contributes the
  // conservative edge `c:<Child> -> r:<Definer>:<childrenRecipeId>`. This is what
  // refuses a component that projects the children of a reference back into
  // itself (an unbounded mount, not just a static recursion).
  const projectsChildrenByName = new Map(
    module.components.map(
      (component) => [component.name, componentProjectsChildren(component)] as const,
    ),
  );
  for (const component of module.components) {
    const projectionEdges: ChildrenProjectionEdge[] = [];
    collectChildrenProjectionEdges(component, projectionEdges);
    for (const edge of projectionEdges) {
      if (projectsChildrenByName.get(edge.projectingComponent) !== true) continue;
      const fromEdges = edges.get(`c:${edge.projectingComponent}`);
      const toKey = `r:${edge.definingComponent}:${edge.recipeId}`;
      if (fromEdges === undefined || !edges.has(toKey)) continue;
      fromEdges.push({ to: toKey, span: edge.span });
    }
  }
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  const path: string[] = [];
  const visit = (key: string): IrDiagnostic | null => {
    color.set(key, GRAY);
    path.push(key);
    for (const edge of edges.get(key) ?? []) {
      // Unknown/external component targets have no node here and fail closed on
      // their own during emission.
      if (!edges.has(edge.to)) continue;
      const targetColor = color.get(edge.to) ?? WHITE;
      if (targetColor === GRAY) {
        const cycleKeys = path.slice(path.indexOf(edge.to));
        const recipeCycle =
          cycleKeys.some((entry) => entry.startsWith('r:')) || edge.to.startsWith('r:');
        const cycle = [...cycleKeys, edge.to]
          .map((entry) => labels.get(entry) ?? entry)
          .join(' -> ');
        return {
          severity: 'error',
          code: recipeCycle ? 'OEIR_LEAF_RECIPE_CYCLE' : 'OEIR_LEAF_COMPONENT_CYCLE',
          message: recipeCycle
            ? `recipe insertion cycle: ${cycle}`
            : `component reference cycle: ${cycle}`,
          span: edge.span,
          origin: 'ir-object',
        };
      }
      if (targetColor === WHITE) {
        const found = visit(edge.to);
        if (found !== null) return found;
      }
    }
    path.pop();
    color.set(key, BLACK);
    return null;
  };
  let cycle: IrDiagnostic | null = null;
  for (const component of module.components) {
    const key = `c:${component.name}`;
    if ((color.get(key) ?? WHITE) !== WHITE) continue;
    cycle = visit(key);
    if (cycle !== null) break;
  }
  return { cycle, inheritedNamespace: inherited, usesRegistry: facts.usesRegistry };
}
