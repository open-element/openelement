/**
 * module-vocabulary.ts — the single definition of the router's module-scan
 * vocabulary for the element semantic core.
 *
 * The semantic core knows no router: its module scan recognizes a
 * page-definition or element-registration binding only when the host injects
 * the binding identity ({moduleSpecifier, exportName, kind}). Router is that
 * host — this module is the one place the router's bindings are written, and
 * every router call site that scans module sources injects it, so the scan and
 * the direct-page grammar cannot drift (#1473 item 3, the static-sidecar
 * admission pattern). The page-definition binding is the internal transform
 * helper (`@openelement/router/internal/page`), never a public author export.
 */

import type { ModuleVocabularyDescriptor } from './module-descriptors.ts';

/** The module vocabulary router injects into `analyzeModuleSemantics`. */
export const ROUTER_MODULE_VOCABULARY: readonly ModuleVocabularyDescriptor[] = [
  {
    // Internal descriptor binding injected by the direct-page transform; it is
    // deliberately absent from the public root entry (no author-facing
    // page-definition factory exists).
    moduleSpecifier: '@openelement/router/internal/page',
    exportName: 'attachPageDescriptor',
    kind: 'page-definition',
  },
  {
    moduleSpecifier: '@openelement/router',
    exportName: 'defineElement',
    kind: 'element-registration',
  },
  // `defineIsland` is deliberately absent: the element package retired the
  // defineIsland() runtime and the router never exported the name (the
  // absence is pinned by the authoring surface tests), so the scan fails
  // closed on the unresolvable import instead of recognizing it.
];
