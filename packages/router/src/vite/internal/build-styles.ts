import type { StoredIslandStyleDeclaration } from './island-style-declarations.ts';
import type { RouteDocumentStyleLinks } from './ssg/route-style-links.ts';
import type { RegisteredStyleRequest } from './style-requests.ts';

export interface BuildStyleState {
  readonly declarations: Map<string, StoredIslandStyleDeclaration>;
  readonly requests: Map<string, RegisteredStyleRequest>;
  readonly importers: Map<string, string | undefined>;
  readonly devResourceEdges: Map<string, string>;
  routeDocumentLinks?: RouteDocumentStyleLinks;
  clientIslandAssets?: Map<string, string[]>;
  clientIslandUtilityTags?: ReadonlySet<string>;
}

// The build context is shared by the outer scan and the inline builds. Keep
// these internal handoffs off its public declaration, with the context as
// the only key and no retained "current build" for unrelated projects.
const stylesByContext = new WeakMap<object, BuildStyleState>();

export function buildStyles(context: object): BuildStyleState {
  let state = stylesByContext.get(context);
  if (state === undefined) {
    state = {
      declarations: new Map(),
      requests: new Map(),
      importers: new Map(),
      devResourceEdges: new Map(),
    };
    stylesByContext.set(context, state);
  }
  return state;
}

export function resetBuildStyles(context: object): void {
  stylesByContext.delete(context);
}
