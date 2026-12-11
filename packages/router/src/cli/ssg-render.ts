/**
 * SSG render evidence wiring for the Router build CLI.
 *
 * build-ssg.ts delegates page rendering to the adapter-agnostic
 * internal/ssg pipeline and supplies the tooling-specific evidence
 * (build-manifest printing) through this hook.
 */

import type { InternalSsgRenderEvidence } from '../vite/internal/ssg/ssg-render.ts';
import { printBuildManifest, type ClientScanData } from '../vite/build-manifest.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';

const emptyClientScan: ClientScanData = {
  islands: [],
  clientEntry: null,
  sharedChunks: [],
  totalJsBytes: 0,
  totalJsGzipBytes: 0,
};

export function createSsgRenderEvidence(ctx?: OpenElementBuildContext): InternalSsgRenderEvidence {
  if (!ctx) return {};

  return {
    i18nOptions: ctx.plugins.i18nOptions,
    admissionDecisions: ctx.phase1.ssrAdmissionPlan?.decisions || [],
    manifestBudget: ctx.phase3.manifestBudget,
    onPrintBuildManifest: (input, publicFiles) => {
      // The island chunk classification is the Phase 2 client asset
      // manifest's identity record — the same record the pages were rendered
      // from, retained on the build context.
      printBuildManifest({
        ...input,
        publicFiles,
        clientAssets: ctx.clientAssetManifest,
        // Phase 2 measures any emitted browser entry. Without one (CSS-only
        // or skipped), retained files in the working tree are not its payload.
        clientScan: ctx.phase2BuildManifest ?? emptyClientScan,
      });
    },
  };
}
