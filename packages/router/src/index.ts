export {
  classifyActionResult,
  defineIslandConfig,
  definePage,
  fail,
  isActionFailure,
  isOpenElementNotFound,
  isOpenElementRedirect,
  notFound,
  OpenElementActionFailure,
  OpenElementNotFound,
  OpenElementRedirect,
  projectPageProps,
  redirect,
} from './authoring.ts';
export type {
  ActionOutcome,
  FunctionPageComponent,
  IslandConfig,
  IslandDeliveryStrategy,
  IslandPropertyConfig,
  JsonValue,
  OpenElementFunctionPageDescriptor,
  OpenElementPageDescriptor,
  PageComponentConstructor,
  PageErrorProjector,
  PageHead,
  PageHeadResolver,
  PagePropsContext,
  PagePropsProjector,
  ServerPageComponent,
  StructuredDataEntry,
} from './authoring.ts';

// Re-export route data types from protocol for convenience
export type {
  Action,
  ActionContext,
  ActionResult,
  Loader,
  LoaderContext,
  ProblemDetails,
  ServerRouteContext,
  ServerRouteMetadata,
} from '@openelement/protocol/data';
export { ACTION_FETCH_HEADER, PROBLEM_JSON_MEDIA_TYPE } from '@openelement/protocol/data';

// OpenElement-owned request context contract and convenience constructor.
// This is the single canonical RequestContext authority. Adapters build it
// from their own request event:
//   - the Nitro integration (nitro-mount.ts) re-implements the
//     shape inline (createNitroRequestContext) because generated Nitro server
//     output must stay free of unresolved bare package imports; the type-only
//     import in nitro-mount pins it to this contract.
// There is no request-driver-bridge export: each adapter owns its own
// request-event -> RequestContext construction.
export { createRequestContext } from './model.ts';
export type { CreateRequestContextOptions, OpenElementRequestContext } from './model.ts';

// Framework configuration surface (#1411): `openelement.config.ts` imports
// defineConfig from here. Host-neutral — this module reads no files and
// imports no host APIs; loading lives in @openelement/router/vite and
// @openelement/router/cli/*.
export {
  CONVENTION_LAYOUT_PATH,
  CONVENTION_LAYOUT_SUFFIX,
  CONVENTION_LAYOUT_TAG,
  CONVENTION_BASE_DIR,
  CONVENTION_COMPONENTS_DIR,
  CONVENTION_HEAD_PATH,
  CONVENTION_HEAD_SUFFIX,
  CONVENTION_ISLANDS_DIR,
  CONVENTION_PACKAGE_JSON,
  CONVENTION_ROUTES_DIR,
  CONVENTION_STYLES_SUFFIX,
  CONVENTION_TOKENS_PATH,
  conventionLayoutPath,
  conventionHeadPath,
  conventionTokensPath,
  defineConfig,
  OPEN_ELEMENT_LAYOUT_KEYS,
  OPEN_ELEMENT_BUILD_KEYS,
  OPEN_ELEMENT_CONFIG_FILE,
  OPEN_ELEMENT_CONFIG_KEYS,
  OPEN_ELEMENT_DIRS_KEYS,
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_HEAD_SCRIPT_KEYS,
  OPEN_ELEMENT_HEAD_STRING_KEYS,
  OPEN_ELEMENT_I18N_KEYS,
  OPEN_ELEMENT_MIDDLEWARE_KEYS,
  OPEN_ELEMENT_STYLES_KEYS,
  resolveDirs,
} from './config.ts';
export type {
  OpenElementBuildConfig,
  OpenElementDirsConfig,
  OpenElementHeadConfig,
  OpenElementHeadScript,
  OpenElementI18nConfig,
  OpenElementUserConfig,
} from './config.ts';
