/** Light-root scalar-property island driver. */
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import { assertGeneratedLightFocus } from './descriptor-core.ts';
import { buildScalarDirectClass } from './direct-scalar-driver.ts';
import { createScalarPropertySupport, type DirectScalarLightOptions } from './direct-scalar.ts';
import type { ResolveRoot } from './direct-common.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

const lightRoot: ResolveRoot<HTMLElement> = (host, state) => {
  if (state.root === null) {
    if (host.shadowRoot !== null) {
      throw frameworkError(
        'OEIR_SHELL_ROOT_MODE_MISMATCH',
        RUNTIME_MESSAGES_ENABLED
          ? '[generated-element] light root found a shadow root'
          : 'OEIR_SHELL_ROOT_MODE_MISMATCH',
        { phase: 'csr' },
      );
    }
    state.root = { kind: 'light', root: host, created: false };
  }
  return state.root;
};

export function createDirectScalarLightElementClass(
  options: DirectScalarLightOptions,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  assertGeneratedLightFocus(rest.delegatesFocus);
  return buildScalarDirectClass(
    {
      ...rest,
      loadClaimRecovery: loadGeneratedClaimRecovery,
      propertySupport: createScalarPropertySupport(properties),
    },
    lightRoot,
  );
}
