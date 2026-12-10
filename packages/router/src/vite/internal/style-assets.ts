/**
 * Authored island sheets use the same build-scoped edge keys for client
 * emission, SSR URLs and dev resources. Vite processes each CSS file; the
 * adapter carries a stylesheet object or URL to its consumer.
 */

export {
  fetchSheetAdapterModule,
  inlineCssModuleText,
  styleAssetFileName,
  styleAssetGraphId,
  styleAssetHash,
  styleAssetRegistryKey,
  type StyleAssetRecord,
} from './style-assets-identity.ts';
export {
  clientStyleAssetPlugin,
  cssAssetUrl,
  type StyleAssetEmission,
  type StyleAssetEmitContext,
} from './style-assets-edge.ts';
export {
  serverRenderedStyleEdgesPlugin,
  type ServerRenderedSeeds,
} from './style-assets-server-edges.ts';
export { serverStyleAssetPlugin } from './style-assets-server-build.ts';
export {
  devAuthoredIslandStyleGraphIds,
  devAuthoredIslandStyleKeys,
  devAuthoredIslandStyleUrls,
  devAuthoredStyleDigestOfPath,
  devAuthoredStyleUrl,
  devSheetAdapterModule,
  devStyleAssetPlugin,
  devStyleDigest,
} from './style-assets-dev.ts';
