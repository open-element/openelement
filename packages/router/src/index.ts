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
  ActionFailure,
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
  ActionResult,
  Loader,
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

// Framework configuration surface (#1411): `openelement.config.ts`
// default-exports a plain object typed with `OpenElementUserConfig`
// (`satisfies OpenElementUserConfig`). Host-neutral — this module reads
// no files and imports no host APIs; loading lives in
// @openelement/router/vite and @openelement/router/cli/*.
export type {
  OpenElementBuildConfig,
  OpenElementDirsConfig,
  OpenElementHeadConfig,
  OpenElementHeadScript,
  OpenElementI18nConfig,
  OpenElementUserConfig,
} from './config.ts';

export { json } from './page-api.ts';
export type {
  ActionContext,
  ActionData,
  LoaderContext,
  LoaderData,
  PageProps,
  RouteRequestContext,
} from './page-api.ts';

export { Form } from './form.ts';
export type { FormProps } from './form.ts';
export { errorCodes } from './error-catalog.ts';
