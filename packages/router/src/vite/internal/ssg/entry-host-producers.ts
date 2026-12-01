/**
 * Generated host producer resolution for the server entry (extracted from
 * entry-orchestrator.ts).
 *
 * The island scan resolved one compiler-owned host identity per local island;
 * the descriptor re-attaches it. This module folds that carrier into the two
 * facts the entry needs: the SSR-admitted island list and the map of island
 * tag -> compiler-returned host export name. Only an ssr-admitted island whose
 * identity is `producer` gets the host pairing; every other island keeps its
 * existing class-registration bytes. The identity is read through the shared
 * resolver, never re-derived from a namespace scan.
 */

import type { EntryDescriptor, IslandDecl } from '@openelement/protocol/ssg';
import { readGeneratedElementHost } from './generated-element-host-metadata.ts';
import { buildError, DescriptorErrorCode } from '../../../internal/error-codes.ts';

/**
 * The exact identifier grammar a compiler-emitted generated host export name
 * must satisfy before it is interpolated into a static named import. The
 * compiler derives `${rootName}__ssrHost` from an already-validated identifier,
 * so this gate only refuses a hand-built/forged descriptor carrier; it is not a
 * naming rule (the name itself is always the compiler's return value).
 */
const GENERATED_HOST_EXPORT_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** The SSR-admitted islands and their compiler-owned host producer exports. */
export interface GeneratedHostProducers {
  ssrIslands: IslandDecl[];
  generatedHostExports: Map<string, string>;
}

/**
 * Resolve the compiler fact -> static named import pairing for the generated
 * entry. Throws a coded descriptor refusal when an SSR-admitted generated
 * island has no compiler-emitted producer (the build could never honour it).
 */
export function resolveGeneratedHostProducers(desc: EntryDescriptor): GeneratedHostProducers {
  // --- M11 generated host producers: compiler fact -> static named import ---
  // The island scan resolved one compiler-owned host identity per local island
  // (`generatedElementHost`); the descriptor re-attaches it. Only an
  // ssr-admitted island whose identity is `producer` gets the host pairing: the
  // name is the compiler's `ssrHostExport` return value, read (never re-derived
  // and never scanned from the namespace). Every other island keeps its
  // existing class-registration bytes.
  const ssrRenderableTags = new Set(desc.ssrAdmissionPlan.renderableTags);
  const ssrIslands = desc.islands.filter((island) => ssrRenderableTags.has(island.tagName));
  const generatedHostExports = new Map<string, string>();
  for (const island of ssrIslands) {
    // The island META carries the identity for a module the island scan saw. A
    // page-local component is not in that scan: its identity is the
    // static-component record's compiler-returned export (P-2/P-4), which is the
    // SAME fact read through the same resolver at scan time. One pairing channel,
    // two producers of the fact — never a derived name.
    const staticProducer = (desc.staticComponents ?? []).find(
      (component) => component.tagName === island.tagName,
    )?.generatedHostExport;
    const identity =
      readGeneratedElementHost(island) ??
      (staticProducer === undefined
        ? undefined
        : {
            kind: 'producer' as const,
            component: island.tagName,
            ssrHostExport: staticProducer,
          });
    if (
      identity === undefined ||
      identity.kind === 'lane-declined' ||
      identity.kind === 'lane-refused'
    ) {
      continue;
    }
    if (identity.kind === 'light-producer') continue;
    if (identity.kind === 'light-no-producer') {
      if (island.ssr === true) {
        throw buildError(
          DescriptorErrorCode.MODULE_IMPORT,
          `[openElement] SSR-admitted generated light island <${island.tagName}> has no ` +
            'compiler-emitted render producer. Set openElement.ssr to false for a client-only ' +
            'island, or use a component shape that emits an SSR producer.',
        );
      }
      continue;
    }
    if (identity.kind === 'missing-producer') {
      // Shadow lane the compiler admitted, but no `<Name>__ssr` was emitted, so
      // there is no host artifact to serve: this island would fail every nested
      // render with PROGRAM_MISSING at request time. Fail closed at build with
      // the existing coded descriptor refusal instead of generating entry bytes
      // the build could never honour.
      throw buildError(
        DescriptorErrorCode.MODULE_IMPORT,
        `[openElement] SSR-admitted generated island <${island.tagName}> has no compiler-emitted ` +
          'host producer (the shadow leaf emitted no __ssr). Set openElement.ssr to false for ' +
          'a client-only island, or make the component emit the content-only __ssr producer.',
      );
    }
    // kind === 'producer': the compiler-owned emitted export identity.
    if (!GENERATED_HOST_EXPORT_IDENTIFIER.test(identity.ssrHostExport)) {
      throw buildError(
        DescriptorErrorCode.MODULE_IMPORT,
        `[openElement] the compiler-returned generated host producer export ` +
          `${JSON.stringify(identity.ssrHostExport)} for island <${island.tagName}> is not a ` +
          'valid JavaScript identifier and cannot be statically imported.',
      );
    }
    generatedHostExports.set(island.tagName, identity.ssrHostExport);
  }

  return { ssrIslands, generatedHostExports };
}
