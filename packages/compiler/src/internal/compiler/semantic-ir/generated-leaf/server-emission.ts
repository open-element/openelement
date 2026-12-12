/**
 * Emit server HTML from the same component model.
 *
 * The SSR entry point lives here: `emitSsrFunction` tries the compile-time
 * static slice (`server-static.ts`) first and falls back to the dynamic
 * `<Name>__ssr(props, host)` producer (`server-producer.ts`). The walk, the
 * element serializer, the component references and the shared emission record
 * are cohesive sibling modules (Alpha18 L1 split).
 */

import { EmissionHelpers } from './runtime-imports.ts';
import {
  type FunctionModelNode,
  type FunctionModelComponent,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  componentProjectsChildren,
  lightSlotAnchorsEnabled,
  ssrSlotAnchorOrdinals,
} from './structure.ts';
import { SSR_SUFFIX, type LeafEmissionContext } from './emission.ts';
import { emitDynamicSsrFunction } from './server-producer.ts';
import type { SsrEmission } from './server-state.ts';
import { failedSsr, ssrEmitState } from './server-state.ts';
import { staticSsrDirectory, staticSsrExpression } from './server-static.ts';

/**
 * Emit the SSR function for a claimable component. A fully static component
 * keeps the M08-1a `__ssr()` form (no parameters, byte-identical output); a
 * component with an admitted dynamic slot gets the M08-1b
 * `__ssr(props, host)` form. Returns `null` when the tree is outside the
 * producer slice.
 *
 * `lightRoot` is the ONE gate for the slot-anchor family. It is true only for
 * the root component of a light-descriptor generated element; a shadow root's
 * children are distributed by the platform (a `<slot>` in the shadow tree plus
 * light DOM after `</template>`) and a hostless leaf module is not a host, so
 * both emit no anchor and keep their pre-slice bytes.
 */
export function emitSsrFunction(
  file: string,
  component: FunctionModelComponent,
  rootDirectory: readonly FunctionModelNode[] | null,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  emission: LeafEmissionContext,
  lightRoot: boolean,
  /**
   * ADR-0183 D-4 compiler-private marker: the ELEMENT ROOT component whose
   * `signal`/`computed` resources the producer must create per render, because
   * the element host record has no bindings channel. `null` for a hostless leaf
   * module, whose consumer supplies the bindings record (unchanged behavior).
   */
  rootComponent: string | null,
  /**
   * A18-06: this module's SSR producer is the CROSS-MODULE side of the
   * `children` channel (recipe lane), so its exported wrapper reads the
   * caller-supplied renderer from `props.children`. False keeps the island
   * root's fail-closed `null` renderer and its pre-existing bytes.
   */
  crossModuleChildren: boolean,
  helpers: EmissionHelpers,
  /**
   * A18-06 increment B: this module is a CROSS-MODULE recipe child, so its own
   * `signal`/`computed` resources are created per render INSIDE the producer —
   * the same ADR-0183 D-4 per-render rule the island root uses, because the
   * child's caller supplies no bindings record the resource could live in. False
   * for island/leaf modules and keeps their pre-existing bytes.
   */
  ownStateProducer = false,
  /**
   * The expression the emitted producer binds its props parameter to, or null
   * for the raw caller record. Only the ELEMENT ROOT producer receives one.
   */
  ssrPropsSource: string | null = null,
): SsrEmission | null {
  // The gate runs FIRST, on its own emit state: a dynamic slot name must be
  // refused before any byte is emitted, and both producer shapes below share the
  // resulting map so a static and a dynamic tree cannot disagree about an
  // ordinal. A null map means "emit nothing" — the byte-identity cases, where no
  // emission site is reached at all.
  // The static walk can refuse a later node after emitting earlier fragments.
  const staticHelpers = new EmissionHelpers();
  const state = ssrEmitState(
    component,
    file,
    component.propsParam,
    componentByName,
    emission,
    componentProjectsChildren(component),
    staticHelpers,
  );
  const enabled = lightSlotAnchorsEnabled(state, lightRoot);
  if (state.diagnostics.length > 0) return failedSsr(state);
  // The SSR producers INLINE conditions and list templates (mount/claim emit
  // them as their own chunks), so this map descends into both: a slot inside a
  // branch still needs an ordinal, and it must be the one the producer writes.
  const slots = enabled ? ssrSlotAnchorOrdinals(component.roots) : null;
  let expression: string | null;
  if (rootDirectory !== null) {
    expression = staticSsrDirectory(staticHelpers, rootDirectory, slots);
  } else {
    expression = staticSsrExpression(
      staticHelpers,
      component.roots,
      !emission.inheritedNamespace.has(`c:${component.name}`),
      slots,
    );
  }
  if (
    expression !== null &&
    component.propsPattern === undefined &&
    component.setupConditions === undefined
  ) {
    helpers.mergeRuntime(staticHelpers);
    return {
      lines: [
        `export function ${component.name}${SSR_SUFFIX}() {`,
        `  return ${expression};`,
        '}',
        '',
      ],
      diagnostics: [],
      segments: [],
      placements: [],
    };
  }
  const dynamicHelpers = new EmissionHelpers(helpers.captures);
  dynamicHelpers.registerComponent(component);
  const emitted = emitDynamicSsrFunction(
    file,
    component,
    records,
    componentByName,
    emission,
    slots,
    (rootComponent !== null && component.name === rootComponent) || ownStateProducer,
    crossModuleChildren,
    dynamicHelpers,
    rootComponent !== null && component.name === rootComponent ? ssrPropsSource : null,
  );
  if (emitted !== null && emitted.diagnostics.length === 0) helpers.mergeRuntime(dynamicHelpers);
  return emitted;
}
