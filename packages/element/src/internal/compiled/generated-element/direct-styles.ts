/**
 * Optional style-adoption and document-theme support for the legacy direct
 * factories. The lean production scalar/env factories omit this module so
 * their shared chunk stays free of `CompiledStyleScope`, `ThemeHosts` and the
 * stylesheet delivery guards.
 */
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { CompiledStyleScope, themeHosts } from '../../../open-element-styles.ts';
import { normalizeGeneratedStyles } from './descriptor-core.ts';
import { generatedClientStyles } from './generated-client-styles.ts';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import type {
  DirectRecipeOptions,
  DirectShadowProjectionOptions,
  DirectStyleSupport,
  DirectThemeSupport,
} from './direct-common.ts';
import { createDirectLightElementClassBase } from './direct-light-recipe.ts';
import { createDirectShadowProjectionClient } from './direct-shadow.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

export const themeSupport: DirectThemeSupport = {
  connect: (host) => themeHosts.connect(host),
  disconnect: (host) => themeHosts.disconnect(host),
};

export function createStyleSupport(
  styles: readonly StyleSheetLike[] | undefined,
): DirectStyleSupport {
  const normalized = normalizeGeneratedStyles(styles);
  return {
    connect(current, constructor, root, canAdoptDeclared) {
      const selected = generatedClientStyles(constructor, normalized, canAdoptDeclared, root);
      if (selected === undefined) return current;
      const scope = (current as CompiledStyleScope | null) ?? new CompiledStyleScope();
      scope.connect(root, selected);
      return scope;
    },
  };
}

export interface DirectStyledOptions {
  readonly styles?: readonly StyleSheetLike[];
}

/** Production client-only light direct driver (lazy recovery). */
export function createDirectLightElementClass(
  options: DirectRecipeOptions & DirectStyledOptions,
): GeneratedElementConstructor {
  const { styles, ...rest } = options;
  return createDirectLightElementClassBase({
    ...rest,
    loadClaimRecovery: loadGeneratedClaimRecovery,
    styleSupport: createStyleSupport(styles),
    themeSupport,
  });
}

/** Production theme-only direct shadow driver (lazy recovery). */
export function createDirectShadowClient(
  options: DirectShadowProjectionOptions & DirectStyledOptions,
): GeneratedElementConstructor {
  const { styles: _styles, ...rest } = options;
  return createDirectShadowProjectionClient({
    ...rest,
    loadClaimRecovery: loadGeneratedClaimRecovery,
    themeSupport,
  });
}
