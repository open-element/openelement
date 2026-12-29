/**
 * ADR-0185 D-2/D-6 — the recipe-child grammar (split from `recipe-module.ts` to
 * keep that file inside its served size; the grammar is one vocabulary, so it
 * lives in one file).
 *
 * A18-06 widened the slice in three directions and left every other refusal in
 * place: the child may project `props.children`, it may reference a
 * HOST-RESOLVED cross-module recipe as JSX (depth-2, same frozen entry ABI), and
 * — increment B — it may own per-projection local resources. The refusals are
 * coded and authored-located: every shape this lane cannot emit an entry for
 * fails before any bytes exist.
 */

import type {
  FunctionModelComponent,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission-context.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from './contract.ts';

/** The coded reason one component is outside the recipe-child grammar. */
interface RecipeShapeRefusal {
  readonly code: string;
  readonly message: string;
}

/**
 * Static sources whose value a server render cannot reproduce: the SSR producer
 * and the claim both evaluate an own-state initializer, so such a read would
 * make the claimed state a DIFFERENT value from the rendered bytes with no
 * diagnostic. The check is deliberately a conservative lexical one (the lowered
 * initializer text) rather than a purity proof: a call through an imported
 * helper is not analysed, and that limit is stated in the docs.
 */
const NONDETERMINISTIC_INITIALIZER_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly label: string;
}> = [
  { pattern: /\bMath\s*\.\s*random\b/, label: 'Math.random()' },
  { pattern: /\bDate\s*\.\s*now\b/, label: 'Date.now()' },
  { pattern: /\bnew\s+Date\s*\(\s*\)/, label: 'a zero-argument `new Date()`' },
  { pattern: /(?:^|[^.\w])Date\s*\(\s*\)/, label: 'a zero-argument `Date()`' },
];

/** The first statically detectable non-deterministic source, or null. */
function nondeterministicInitializerSource(lowered: string): string | null {
  for (const candidate of NONDETERMINISTIC_INITIALIZER_PATTERNS) {
    if (candidate.pattern.test(lowered)) return candidate.label;
  }
  return null;
}

/** The DOM write channels a B2 child may use without own state. */
const RECIPE_DOM_WRITE_CHANNELS: ReadonlySet<string> = new Set([
  'attribute',
  'boolean',
  'property',
  'class',
]);

/**
 * The DOM write channels an OWN-STATE child may use: the pre-slice four plus the
 * client-only channels that make the state observable (an event handler is the
 * write path, a ref handle is the node accessor). Both are installed per
 * projection on the caller-owned scope in every phase, exactly like an island's.
 */
const RECIPE_OWN_STATE_DOM_WRITE_CHANNELS: ReadonlySet<string> = new Set([
  ...RECIPE_DOM_WRITE_CHANNELS,
  'event',
  'ref',
]);

interface RecipeShapeOptions {
  readonly crossModuleChildren: boolean;
  readonly ownState: boolean;
  readonly localComposition: boolean;
}

export function recipeShapeRefusal(
  root: FunctionModelComponent,
  externalTargets: ReadonlyMap<string, ExternalComponentTarget>,
  localComponents: ReadonlyMap<string, FunctionModelComponent>,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  options: RecipeShapeOptions,
): (RecipeShapeRefusal & { readonly component: FunctionModelComponent }) | null {
  const pending = [root];
  const checked = new Set<FunctionModelComponent>();
  while (pending.length > 0) {
    const component = pending.pop()!;
    if (checked.has(component)) continue;
    checked.add(component);
    const refusal = recipeBodyRefusal(
      component,
      externalTargets,
      localComponents,
      records,
      options,
      pending,
    );
    if (refusal !== null) return { ...refusal, component };
  }
  // The shared leaf generation pass detects actual mount cycles at their
  // reference spans, so this walk only has to visit each reachable body once.
  return null;
}

function recipeBodyRefusal(
  component: FunctionModelComponent,
  externalTargets: ReadonlyMap<string, ExternalComponentTarget>,
  localComponents: ReadonlyMap<string, FunctionModelComponent>,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  options: RecipeShapeOptions,
  pending: FunctionModelComponent[],
): RecipeShapeRefusal | null {
  const { crossModuleChildren, ownState, localComposition } = options;
  const unsupported = (message: string): RecipeShapeRefusal => ({
    code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
    message,
  });
  if (component.propsParam === null && component.propsPattern === undefined && !localComposition) {
    return unsupported(
      'it has no named props parameter (the destructured/rest props shape needs the props-type gate the island lane owns)',
    );
  }
  for (const resource of component.resources) {
    if (!ownState) {
      return unsupported(
        'it declares own component resources (signal/computed/local/ref/context/host); a B2 child owns no reactive state and reads only its props',
      );
    }
    if (resource.kind === 'context' || resource.kind === 'host') {
      return unsupported(
        `it declares the '${resource.kind}' resource; context ownership and useHost across a module boundary are outside the B2 slice`,
      );
    }
    if (resource.kind === 'signal' || resource.kind === 'computed' || resource.kind === 'local') {
      if (resource.expression === null) {
        return unsupported(
          `it declares own state '${resource.name}' with no lowered initializer; the per-projection form needs an initializer the server and the claim can both evaluate`,
        );
      }
      const record = records.get(resource.expression.id);
      const source =
        record === undefined ? null : nondeterministicInitializerSource(record.lowered);
      if (source !== null) {
        return {
          code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_NONDETERMINISTIC,
          message:
            `it declares own state '${resource.name}' initialized from ${source}; the server renderer and ` +
            'the claim would evaluate different values, so the claimed state could not agree with the ' +
            "rendered bytes (keep wall-clock and RNG reads out of a shared child's setup)",
        };
      }
    }
  }
  if (component.lifecycle.length > 0) {
    return unsupported(
      'it declares lifecycle intrinsics; lifecycle placement across a module boundary is outside the B2 slice',
    );
  }
  if (component.usesHostElement === true) {
    return unsupported(
      'it uses host-element operations (emit/useHost); a cross-module recipe child has no owning element channel',
    );
  }
  if (component.contextProviders.length > 0) {
    return unsupported(
      'it provides context; the provider/owner scope across a module boundary is outside the B2 slice',
    );
  }
  if (component.recipes.length > 0) {
    return unsupported(
      'it declares a reusable JSX value; recipe definitions inside a composed child are outside the B2 slice',
    );
  }
  const writeChannels = ownState ? RECIPE_OWN_STATE_DOM_WRITE_CHANNELS : RECIPE_DOM_WRITE_CHANNELS;
  let refusal: RecipeShapeRefusal | null = null;
  const visit = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      if (refusal !== null) return;
      if (node.kind === 'condition' || node.kind === 'list') {
        refusal = unsupported(
          'it contains a condition or a list; the B2 child slice admits static/dynamic text and attribute slots only',
        );
        return;
      }
      if (node.kind === 'insertion-site') {
        refusal = unsupported(
          'it composes an insertion site; reusable JSX values inside a composed child are outside the B2 slice',
        );
        return;
      }
      if (node.kind === 'component-ref') {
        if (node.forwardsChildren && !crossModuleChildren) {
          refusal = unsupported(
            'it forwards props.children, but the frozen package ABI v1 has no caller-owned children channel',
          );
          return;
        }
        const local = localComponents.get(node.name);
        if (local !== undefined && localComposition) {
          pending.push(local);
          continue;
        }
        if (!externalTargets.has(node.name)) {
          refusal = unsupported(
            local !== undefined
              ? 'it composes a component declared in the same module; a recipe child composes only host-resolved cross-module recipes in this slice'
              : `it composes '<${node.name}>' from an imported module the host did not resolve to a cross-module recipe; only modules this build compiles as recipe modules are composable`,
          );
          return;
        }
        continue;
      }
      if (node.kind === 'children-projection') {
        // A18-06: admitted only when this build can carry the caller-owned
        // children channel (the in-build recipe lane). The precompiled package
        // producer compiles through the same lane but ships ABI v1 bytes no
        // consumer can hand a recipe/renderer to, so it stays refused there.
        if (!crossModuleChildren) {
          refusal = unsupported(
            'it projects props.children, but this build compiles it as a PRECOMPILED package component: the frozen package ABI v1 has no caller-owned children channel, so a consumer could not supply the recipe',
          );
          return;
        }
        continue;
      }
      if (node.kind === 'element') {
        for (const attribute of node.attributes) {
          if (attribute.kind === 'dynamic' && !writeChannels.has(attribute.channel)) {
            refusal = unsupported(
              `it writes the '${attribute.channel}' channel; a B2 child's DOM writes are the ` +
                `${[...writeChannels].join('/')} channels only`,
            );
            return;
          }
        }
        visit(node.children);
        continue;
      }
      if (node.kind === 'fragment') visit(node.children);
    }
  };
  visit(component.roots);
  return refusal;
}
