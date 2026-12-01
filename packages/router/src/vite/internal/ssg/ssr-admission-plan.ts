/**
 * The SSR admission plan (extracted from entry-descriptor.ts).
 *
 * Folds the island declarations and the CEM compatibility classifications into
 * the one `SsrAdmissionPlan` the emitted entry registers: expanded delivery
 * aliases, the renderable/client-only/rejected tag split with per-tag reasons,
 * the recorded foreign tags and the per-island decisions.
 */

import type { IslandDecl, SsrAdmissionPlan } from '@openelement/protocol/ssg';
import type { CompatibilityClassification } from '../../framework.ts';
import type { SsrAdmissionDecision } from '@openelement/element';
import { expandIslandDeliveryDecl } from './island-scanner.ts';

export function buildSsrAdmissionPlan(
  islands: IslandDecl[],
  cemClassifications: CompatibilityClassification[] = [],
  foreignTags: string[] = [],
): SsrAdmissionPlan {
  const expandedIslands = islands.flatMap(expandIslandDeliveryDecl);
  const renderableTags: string[] = [];
  const mergedClientOnlyTags: string[] = [];
  const rejectedTags: string[] = [];
  const reasons: Record<string, string> = {};
  const decisions: SsrAdmissionDecision[] = [];
  const seen = new Set<string>();
  const admittedTags = new Set<string>();

  const cemMap = new Map<string, CompatibilityClassification>();
  for (const classification of cemClassifications) {
    cemMap.set(classification.tagName, classification);
  }

  for (const island of expandedIslands) {
    const source = island.source || (island.isPackage ? 'package' : 'local');

    if (seen.has(island.tagName)) {
      const reason = 'duplicate custom element tag';
      rejectedTags.push(island.tagName);
      reasons[island.tagName] = reason;

      if (admittedTags.has(island.tagName)) {
        const rIdx = renderableTags.indexOf(island.tagName);
        if (rIdx !== -1) renderableTags.splice(rIdx, 1);
        const cIdx = mergedClientOnlyTags.indexOf(island.tagName);
        if (cIdx !== -1) mergedClientOnlyTags.splice(cIdx, 1);
        admittedTags.delete(island.tagName);
      }

      decisions.push({
        tagName: island.tagName,
        modulePath: island.modulePath,
        source,
        renderPath: 'rejected',
        reason,
      });
      continue;
    }
    seen.add(island.tagName);

    let renderPath: SsrAdmissionDecision['renderPath'];
    let reason: string;

    const cemClassification = cemMap.get(island.tagName);

    if (cemClassification) {
      const TIER_RENDER_PATH: Record<string, string> = {
        'ssr-capable': 'ssr+client',
        'client-only': 'client-only',
        'experimental-dom': 'client-only',
        rejected: 'rejected',
      };

      const knownTier = cemClassification.tier in TIER_RENDER_PATH;
      renderPath = (TIER_RENDER_PATH[cemClassification.tier] ?? 'client-only') as typeof renderPath;
      reason = knownTier
        ? `CEM ${cemClassification.tier}: ${cemClassification.reason}`
        : `Unknown CEM tier (${cemClassification.tier}) - conservative default to client-only`;
    } else if (island.hydrate === 'only') {
      renderPath = 'client-only';
      reason = island.reason || 'client:only island is excluded from SSR';
    } else if (island.ssr === false) {
      renderPath = 'client-only';
      reason = island.reason || 'openElement.ssr is false';
    } else if (source === 'package') {
      if (island.ssr === true) {
        renderPath = 'ssr+client';
        reason = 'package island with openElement.ssr=true';
      } else {
        renderPath = 'client-only';
        reason =
          'third-party WC package island has no validated SSR capability (explicit client-only interop)';
      }
    } else {
      renderPath = 'ssr+client';
      reason = island.ssr === true ? 'openElement.ssr is true' : 'local island default SSR path';
    }

    if (renderPath === 'ssr+client') {
      renderableTags.push(island.tagName);
      admittedTags.add(island.tagName);
    }
    if (renderPath === 'client-only') {
      mergedClientOnlyTags.push(island.tagName);
      admittedTags.add(island.tagName);
    }
    if (renderPath === 'rejected') {
      rejectedTags.push(island.tagName);
      admittedTags.delete(island.tagName);
    }

    reasons[island.tagName] = reason;
    decisions.push({
      tagName: island.tagName,
      modulePath: island.modulePath,
      source,
      renderPath,
      reason,
    });
  }

  // #979: record foreign custom-element tags discovered in
  // page/island JSX. Visibility only — the tags stay out of
  // renderableTags/clientOnlyTags/rejectedTags so SSR rendering and hydration
  // behavior are byte-identical to the pre-#979 plan; each tag gets an honest
  // source:'foreign' client-only decision instead of being absent. A foreign
  // tag that collides with an island declaration keeps the island decision.
  const recordedForeignTags: string[] = [];
  for (const tagName of foreignTags) {
    if (seen.has(tagName)) continue;
    seen.add(tagName);

    const cemClassification = cemMap.get(tagName);
    const reason = cemClassification
      ? `CEM ${cemClassification.tier}: ${cemClassification.reason}`
      : 'unscanned-foreign-tag';

    recordedForeignTags.push(tagName);
    reasons[tagName] = reason;
    decisions.push({
      tagName,
      modulePath: '',
      source: 'foreign',
      renderPath: 'client-only',
      reason,
    });
  }

  return {
    renderableTags,
    clientOnlyTags: mergedClientOnlyTags,
    rejectedTags,
    reasons,
    decisions,
    cemClassifications,
    ...(recordedForeignTags.length > 0 ? { foreignTags: recordedForeignTags } : {}),
  };
}
