/**
 * The optional style/theme feature: the ONE module a generated class pulls
 * when it needs stylesheet adoption or the document-theme broadcast. A
 * production island whose sheets are already delivered by the DSD template
 * omits the feature and tree-shakes this module (CompiledStyleScope, ThemeHosts
 * and its MutationObserver, adoptedStyleSheets) out of its bundle.
 */
import { OpenElementBase } from '../../../open-element-base.ts';
import { CompiledStyleScope, themeHosts } from '../../../open-element-styles.ts';
import { generatedClientStyles } from './generated-client-styles.ts';
import type { GeneratedElementStyleFeature } from './shell-state.ts';

export const generatedElementStyles: GeneratedElementStyleFeature = {
  base: OpenElementBase,
  createScope: () => new CompiledStyleScope(),
  connectTheme: (host) => themeHosts.connect(host),
  disconnectTheme: (host) => themeHosts.disconnect(host),
  adopt(scope, root, constructor, styles, canAdoptDeclared) {
    const selected = generatedClientStyles(constructor, styles, canAdoptDeclared, root);
    if (selected !== undefined) scope.connect(root, selected);
  },
};
