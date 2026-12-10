/**
 * The generated-island declared style EDGES — the discovery/SSR halves' shared
 * registration step (GH issue #1800).
 *
 * Extracted from `style-assets.ts` so that file keeps its file-size ceiling:
 * this is one cohesive step (a declaration -> a registered compiler style edge),
 * not a second style pipeline.
 */

import { registerStyleEdges, type RegisteredStyleRequest } from './style-requests.ts';
import { islandStyleDeclarations, islandStyleScopeTag } from './island-style-declarations.ts';

/**
 * Register every generated-island style declaration (GH issue #1800) into the
 * compiler's style-edge registry, and return the registered requests so the
 * emission half serves them through the build's ONE emission state.
 *
 * Resolution is the compiler's ONE key derivation: the specifier is joined
 * against the island module's directory by `styleRequestModuleId`. A LIGHT-root
 * island's tag rides as the scope tag, so the emitted asset is the same native
 * `@scope (<tag>)` projection a light-root component's authored sheet gets; a
 * SHADOW-root island's edge carries NO scope tag (the shadow boundary is the
 * isolation), which is the registry's existing shadow-root edge shape — the
 * authored bytes ship verbatim and are declared inside the DSD template
 * (M09-2e / #1803). The island scan already validated the specifier shape, the
 * lane and the root; this pass adds no second validation and no second style
 * pipeline.
 */
export function registerDeclaredIslandStyleEdges(
  styleContext: object,
): Map<string, RegisteredStyleRequest> {
  const edges = new Map<string, RegisteredStyleRequest>();
  for (const declaration of islandStyleDeclarations(styleContext)) {
    const requests = registerStyleEdges(
      styleContext,
      declaration.moduleId,
      declaration.specifiers,
      islandStyleScopeTag(declaration),
    );
    for (const request of requests) {
      edges.set(request.moduleId, request);
    }
  }
  return edges;
}
