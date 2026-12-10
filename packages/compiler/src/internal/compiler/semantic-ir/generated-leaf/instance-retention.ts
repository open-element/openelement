/**
 * The retention plan: which reference sites can be retained (depth-1 and the
 * depth >= 2 retaining-body graph), and the component/setup-body facts that
 * decide every body mode before emission.
 *
 * Split out of `instance-emission.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import type {
  FunctionModelComponent,
  FunctionModelComponentRef,
  FunctionModelModule,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type ModuleImportContext,
  RECIPE_REFERENCE_CALLEE,
  type RetentionPlan,
  isPropsRead,
  type SpanLike,
} from './emission.ts';
import { referencedRecipeIds } from './structure.ts';

/** One emitted component-reference site and the emission context it sits in. */
interface RefSite {
  readonly node: FunctionModelComponentRef;
  /** The component whose emitted body contains the site. */
  readonly owner: string;
  /** Emitted inside a reusable-JSX/children recipe body. */
  readonly inRecipe: boolean;
  /** Emitted inside a list-entry template. */
  readonly inList: boolean;
}

function collectComponentRefSites(
  component: FunctionModelComponent,
  nodes: readonly FunctionModelNode[],
  inRecipe: boolean,
  inList: boolean,
  sink: RefSite[],
): void {
  for (const node of nodes) {
    switch (node.kind) {
      case 'component-ref':
        sink.push({ node, owner: component.name, inRecipe, inList });
        break;
      case 'element':
      case 'fragment':
        collectComponentRefSites(component, node.children, inRecipe, inList, sink);
        break;
      case 'condition':
        collectComponentRefSites(component, node.consequent, inRecipe, inList, sink);
        if (node.alternate !== null) {
          collectComponentRefSites(component, node.alternate, inRecipe, inList, sink);
        }
        break;
      case 'list':
        collectComponentRefSites(component, node.template, inRecipe, true, sink);
        break;
      default:
        break;
    }
  }
}

/**
 * Collect every emitted component-reference site. `recipes` selects whether
 * unreferenced (never emitted) recipes participate: the eligibility fixpoint
 * only counts emitted bodies, while the root-target guard is a deliberate
 * conservative superset and walks every recipe.
 */
function collectModuleRefSites(module: FunctionModelModule, recipes: 'emitted' | 'all'): RefSite[] {
  const sites: RefSite[] = [];
  for (const component of module.components) {
    collectComponentRefSites(component, component.roots, false, false, sites);
    const emitted = recipes === 'all' ? null : referencedRecipeIds(component);
    for (const recipe of component.recipes) {
      if (emitted !== null && !emitted.has(recipe.id)) continue;
      collectComponentRefSites(component, [recipe.target], true, false, sites);
    }
  }
  return sites;
}

/**
 * The root-style setup gateway (`generate.ts` `rootSetup` facts, shared here so
 * one body shape per component): a setup local may read props, other setup
 * locals and plain globals only. Any other read is a host-binding read
 * (`declareReads`'s fallback), and the retained setup scope has no bindings
 * record, so such a component stays legacy and its references emit today's
 * inline text.
 */
function setupReadAllowed(
  read: LoweredExpressionRecord['reads'][number],
  setupLocals: ReadonlySet<string>,
  propsName: string | null,
  imports?: ModuleImportContext,
): boolean {
  if (isPropsRead(read, propsName)) return true;
  if (setupLocals.has(read.name) || setupLocals.has(read.binding.name)) return true;
  if (
    read.value === 'plain' &&
    read.binding.name === read.name &&
    read.binding.scope.path === 'global'
  ) {
    return true;
  }
  // `16b-CTX`: a context TOKEN is normally a static module import (`createContext`
  // in a tokens module). `declareReads` already treats such a read as a direct
  // module reference with no host binding, so the gateway must agree — otherwise
  // a token-bearing consumer is demoted out of the retained-child plan and the
  // context placement gate refuses a shape the lane can actually carry.
  if (imports !== undefined && imports.byLocal.has(read.name)) return true;
  return false;
}

function setupGatewayPasses(
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  imports: ModuleImportContext | undefined,
): boolean {
  // `signal`/`computed` are the only host-binding resource kinds. A `local`
  // snapshot and a `16b-REF` handle are BOTH retained setup values: the handle
  // is built by the factory (its notification callback, when present, reads the
  // same captured scope), so both belong in `setupLocals`.
  const hostBindings = new Set(
    component.resources
      .filter((resource) => resource.kind === 'signal' || resource.kind === 'computed')
      .map((r) => r.name),
  );
  const setupLocals = new Set(
    component.resources
      .filter(
        (resource) =>
          (resource.kind === 'local' || resource.kind === 'ref' || resource.kind === 'context') &&
          resource.recipeId === null &&
          resource.expression !== null,
      )
      .map((resource) => resource.name),
  );
  for (const { name } of component.propsPattern?.bindings ?? []) setupLocals.add(name);
  // `16b-LC` nested/hostless depth-1: a lifecycle callback is placement work,
  // not a resource, but it reads the SAME retained setup scope. Any read the
  // setup gateway cannot evaluate (host binding, recipe reference) keeps the
  // component out of the retained-child plan (the lane's existing
  // `UNBOUND_BINDING` gate then refuses the module).
  for (const hook of component.lifecycle) {
    const record = records.get(hook.callback.id);
    if (record === undefined) return false;
    if (record.lowered.includes(RECIPE_REFERENCE_CALLEE)) return false;
    if (
      !record.reads.every((read) =>
        setupReadAllowed(read, setupLocals, component.propsParam, imports),
      )
    ) {
      return false;
    }
  }
  // `16b-CTX`: a provider THUNK is placement work too — it is re-read inside the
  // retained factory on every connect, so it must be evaluable there.
  for (const provider of component.contextProviders) {
    for (const ref of [provider.token, provider.value]) {
      const record = records.get(ref.id);
      if (record === undefined) return false;
      if (record.lowered.includes(RECIPE_REFERENCE_CALLEE)) return false;
      if (
        !record.reads.every((read) =>
          setupReadAllowed(read, setupLocals, component.propsParam, imports),
        )
      ) {
        return false;
      }
    }
  }
  for (const resource of component.resources) {
    if (resource.recipeId !== null || resource.expression === null) continue;
    if (resource.kind !== 'local' && resource.kind !== 'ref' && resource.kind !== 'context') {
      continue;
    }
    const record = records.get(resource.expression.id);
    if (record === undefined) return false;
    if (record.lowered.includes(RECIPE_REFERENCE_CALLEE)) return false;
    for (const read of record.reads) {
      if (isPropsRead(read, component.propsParam)) continue;
      if (setupLocals.has(read.name) || setupLocals.has(read.binding.name)) continue;
      if (
        read.value === 'plain' &&
        read.binding.name === read.name &&
        read.binding.scope.path === 'global'
      ) {
        continue;
      }
      // `16b-CTX`: a static import is a direct module reference (never a host
      // binding), so a token imported from a tokens module is evaluable here.
      if (imports !== undefined && imports.byLocal.has(read.name)) continue;
      if (hostBindings.has(read.name) || hostBindings.has(read.binding.name)) return false;
      // Every remaining read becomes a host binding in `declareReads`; the
      // retained setup scope has no bindings channel.
      return false;
    }
  }
  return true;
}

/**
 * Compute the retention plan, or `null` when this module emits today's bytes
 * exactly (no eligible site, or a root-target reference).
 *
 * Depth-1 vs depth >= 2 is the SAME fixpoint with one more owner class: a site
 * is retention-eligible when its owner emits retain calls (the root, or a
 * retained component that itself retains children). The plan starts at the
 * greatest candidate set and demotes monotonically, so a component referenced
 * from BOTH a retaining body and a legacy/recipe/list body ends up legacy
 * everywhere (one body shape per component, no runtime probing), and the
 * transaction flag is true only when a retained child is itself a retaining
 * body. A depth-1 module therefore keeps its exact pre-change bytes.
 */
export function planRetention(
  module: FunctionModelModule,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  rootName: string | undefined,
  /**
   * The emission's static import table (S4-01): the plan reads it from the
   * caller's per-emission context instead of a module-level registry.
   */
  imports: ModuleImportContext,
): RetentionPlan | null {
  if (rootName === undefined || !componentByName.has(rootName)) return null;
  // B3b: any reference to the module root, anywhere (reachable body, recipe
  // body, dead component/recipe path) would call the retaining root body with
  // the LEGACY host record (no `instance`), so the whole module is emitted
  // legacy. Reachable root references that the mount-cycle guard refuses keep
  // their existing diagnostic, unchanged; this guard adds none.
  if (collectModuleRefSites(module, 'all').some((site) => site.node.name === rootName)) {
    return null;
  }
  const sites = collectModuleRefSites(module, 'emitted');
  const byTarget = new Map<string, RefSite[]>();
  for (const site of sites) {
    const list = byTarget.get(site.node.name);
    if (list === undefined) byTarget.set(site.node.name, [site]);
    else list.push(site);
  }
  const candidates = new Set<string>();
  for (const component of module.components) {
    if (component.name === rootName) continue;
    if (setupGatewayPasses(component, records, imports)) {
      candidates.add(component.name);
    }
  }
  // Joint greatest fixpoint over two sets:
  //   - retained: non-root components whose body is the retained (leaf) shape;
  //   - retaining: bodies that emit retain calls (root + retained components
  //     whose own body references a retained child).
  // Both start maximal and only shrink, so the iteration terminates and the
  // largest valid plan wins. A target is demoted when ANY of its refs sits in
  // a recipe/list body, comes from an owner that is not root/retained, or comes
  // from an owner that is not a retainer (its body emits no ledger text).
  const retained = new Set(candidates);
  const retaining = new Set<string>([rootName, ...retained]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const name of [...retained]) {
      const targetSites = byTarget.get(name) ?? [];
      if (targetSites.length === 0) {
        retained.delete(name);
        retaining.delete(name);
        changed = true;
        continue;
      }
      const eligible = targetSites.every(
        (site) =>
          !site.inRecipe &&
          !site.inList &&
          retaining.has(site.owner) &&
          (site.owner === rootName || retained.has(site.owner)),
      );
      if (!eligible) {
        retained.delete(name);
        retaining.delete(name);
        changed = true;
      }
    }
    for (const name of [...retaining]) {
      if (name === rootName) continue;
      const ownsRetainedChild = sites.some(
        (site) =>
          site.owner === name && !site.inRecipe && !site.inList && retained.has(site.node.name),
      );
      if (!ownsRetainedChild) {
        retaining.delete(name);
        changed = true;
      }
    }
  }
  const retainedRefs = new Set<FunctionModelComponentRef>();
  for (const site of sites) {
    if (site.inRecipe || site.inList) continue;
    if (!retaining.has(site.owner)) continue;
    if (site.owner !== rootName && !retained.has(site.owner)) continue;
    if (retained.has(site.node.name)) retainedRefs.add(site.node);
  }
  if (retainedRefs.size === 0) return null;
  // The retaining bodies that actually carry a retained ref site (the fixpoint
  // above may leave a retained component in `retaining` only through a stale
  // maximal start; recompute from the selected sites).
  const retainingBodies = new Set<string>([rootName]);
  for (const site of sites) {
    if (!retainedRefs.has(site.node)) continue;
    if (retained.has(site.owner)) retainingBodies.add(site.owner);
  }
  const transaction = sites.some(
    (site) => retainedRefs.has(site.node) && retainingBodies.has(site.node.name),
  );
  const setupBodies = new Set<string>();
  for (const name of retained) {
    const component = componentByName.get(name)!;
    // A hook-bearing retained child needs its `<Name>__setup` factory even when
    // it has no setup local: the factory is the only carrier of its retained
    // connect callbacks + disposal registrations (same one factory as a setup
    // snapshot; no second engine).
    if (
      component.lifecycle.length > 0 ||
      component.contextProviders.length > 0 ||
      component.propsPattern !== undefined ||
      component.resources.some(
        (resource) =>
          (resource.kind === 'local' || resource.kind === 'ref' || resource.kind === 'context') &&
          resource.recipeId === null,
      )
    ) {
      setupBodies.add(name);
    }
  }
  return {
    rootName,
    retainedRefs,
    leafBodies: retained,
    setupBodies,
    retainingBodies,
    transaction,
  };
}

/** One `childrenRecipeId` projection edge (M06b2a mount-graph input). */
export interface ChildrenProjectionEdge {
  /** The component whose mount projects the children recipe (the child). */
  readonly projectingComponent: string;
  /** The defining component whose recipe it is, and the recipe id. */
  readonly definingComponent: string;
  readonly recipeId: string;
  readonly span: SourceSpan;
}

/**
 * Collect every `<Child>…</Child>` reference site in one component's roots: the
 * child mount will project that children recipe whenever `<Child>` itself
 * projects `props.children` (M06b2a). Used by `findMountCycle` to add the
 * conservative projection edge `c:<Child> -> r:<defining>:<childrenRecipeId>`,
 * so a component that projects the children of a reference back to itself is
 * refused instead of emitting an unbounded mount.
 */
export function collectChildrenProjectionEdges(
  component: FunctionModelComponent,
  out: ChildrenProjectionEdge[],
): void {
  const walk = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      switch (node.kind) {
        case 'component-ref':
          if (node.childrenRecipeId !== null) {
            out.push({
              projectingComponent: node.name,
              definingComponent: component.name,
              recipeId: node.childrenRecipeId,
              span: node.span,
            });
          }
          break;
        case 'element':
        case 'fragment':
          walk(node.children);
          break;
        case 'condition':
          walk(node.consequent);
          if (node.alternate !== null) walk(node.alternate);
          break;
        case 'list':
          walk(node.template);
          break;
        default:
          break;
      }
    }
  };
  walk(component.roots);
}

/** One component-local setup snapshot (M03 "evaluate once" resource). */
export interface SetupLocal {
  readonly name: string;
  readonly mutable?: true;
  /**
   * `local` is a snapshot evaluated once in the retained setup factory; `ref`
   * is a `16b-REF` NODE HANDLE the factory builds (one object for the whole
   * element lifetime) and the emitted `ref` channel drives.
   *
   * `signal`/`computed` are the A18-06 increment-B per-projection form: a
   * cross-module recipe child has no retained setup record, so its own reactive
   * resources are created ONCE PER PROJECTION at the head of its mount/claim
   * body and their subscriptions are registered on the projection scope the
   * parent hands the child. They are emitted only by that projection body path
   * (`projectionOwnState`); the retained root/leaf factories keep creating
   * their binding resources through the record, never through this case.
   */
  readonly kind: 'local' | 'ref' | 'context' | 'host' | 'signal' | 'computed';
  /**
   * The record the factory evaluates for a `local`. For a `ref` this is the
   * OPTIONAL attach/detach notification callback (the same record the plain
   * `ref` channel admits), or `null` for a handle-only declaration.
   */
  readonly record: LoweredExpressionRecord | null;
  readonly span: SpanLike;
}

/**
 * The `16b-REF` handle expression the retained setup factory emits.
 *
 * A handle is a CALLABLE with one `current` field, which is exactly what the
 * existing intrinsic `ref` channel already accepts: the channel validates
 * `typeof handler === "function"`, calls it with the element on attach, keeps
 * the returned cleanup for detach, and calls it with `null` after that cleanup
 * ran. So the handle IS the channel value — the ref slice adds no sink kind, no
 * second attachment mechanism and no new cleanup ordering; it only makes the
 * handle survive mount/claim/reconnect by building it in the retained factory.
 *
 * Attach order: `current` is populated BEFORE the notification runs, so an
 * author callback observing the handle sees the node. Detach order is the
 * channel's existing one: the notification's cleanup runs first (while
 * `current` still names the node), then this handle is called with `null`,
 * which clears `current` and forwards `null` to the notification.
 */
