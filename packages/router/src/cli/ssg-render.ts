/**
 * SSG render evidence wiring for the Router build CLI.
 *
 * build-ssg.ts delegates page rendering to the adapter-agnostic
 * internal/ssg pipeline and supplies the tooling-specific evidence
 * (build-manifest printing) through this hook.
 */

import type { SsgRenderEvidence } from '@openelement/protocol/ssg';
import { printBuildManifest } from '../vite/build-manifest.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';

export function createSsgRenderEvidence(ctx?: OpenElementBuildContext): SsgRenderEvidence {
  if (!ctx) return {};

  return {
    i18nOptions: ctx.plugins.i18nOptions,
    admissionDecisions: ctx.phase1.ssrAdmissionPlan?.decisions || [],
    manifestBudget: ctx.phase3.manifestBudget,
    onPrintBuildManifest: (input) => {
      // The island chunk classification is the Phase 2 client asset
      // manifest's identity record — the same record the pages were rendered
      // from, retained on the build context.
      const phase2 = ctx.phase2BuildManifest;
      printBuildManifest({
        ...input,
        clientAssets: ctx.clientAssetManifest,
        // The client directory is final after Phase 2: reuse its scan rather
        // than re-walk/re-gzip the same chunks in the Phase 3 report (S5-04).
        ...(phase2 === null ? {} : { clientScan: phase2 }),
      });
    },
  };
}
