/**
 * Island delivery contracts.
 *
 * Delivery is deliberately a build-side concern. The generated client entry
 * knows only which capability module to import and which custom-element names
 * it can register; it does not know anything about Parts, Blocks, Signals or
 * rendering. A capability module may expose one or many element constructors.
 */

import type { OpenElementDeclaration } from '@openelement/protocol/manifest';
import type {
  ClientIslandEntry,
  IslandDecl,
  IslandDeliveryStrategy,
} from '@openelement/protocol/ssg';
export type { IslandDeliveryStrategy } from '@openelement/protocol/ssg';
import { isValidTagName } from '@openelement/protocol/island';
import type { HydrationStrategy } from '@openelement/protocol/framework';
import {
  checkIslandTags,
  islandTagsConflict,
  checkIslandExports,
} from '../../../internal/island-config.ts';
import { normalizeIslandMedia } from '../../../internal/island-media.ts';
import { buildError, DeliveryErrorCode } from '../../../internal/error-codes.ts';

export {
  ISLAND_DELIVERY_STRATEGIES,
  isIslandDeliveryStrategy,
} from '../../../internal/island-media.ts';

/** One capability module may deliver several native custom elements. */
export type ScopedElements = Record<string, { modulePath: string; exportName: string }>;

export interface ClientIslandDeliveryEntry extends ClientIslandEntry {
  scopedElements?: ScopedElements;
  scopeOwners?: readonly string[];
  /** A media query required when `strategy` is `media`. */
  media?: string;
  /** Optional one-to-many element names served by this module. */
  tags?: readonly string[];
  /** Alias accepted by generated artifact producers. */
  tagNames?: readonly string[];
  /** Named constructor exports keyed by custom-element tag. */
  exportNames?: Readonly<Record<string, string>>;
  /** A compiler-generated island must have a runtime group in the emitted graph. */
  generatedLane?: true;
}

export interface IslandDeliveryMeta {
  media?: string;
  tags?: readonly string[];
  tagNames?: readonly string[];
  exportNames?: Readonly<Record<string, string>>;
}

export type ClientIslandDeliveryInput = ClientIslandEntry | ClientIslandDeliveryEntry;

/**
 * Media queries are data in the generated artifact, never executable source.
 * Keep the value bounded and reject controls before it is passed to
 * `matchMedia`; the code generator still quotes it as a JavaScript literal.
 */
export function validateIslandMediaQuery(media: unknown, context = 'island'): string {
  return normalizeIslandMedia(media, (reason) =>
    buildError(
      DeliveryErrorCode.MEDIA_QUERY,
      `Invalid island media query for ${context}: ${reason === 'empty' ? 'a non-empty string is required' : 'unsafe or oversized value'}`,
    ),
  );
}

/** Validate a one-to-many tag list without executing an island module. */
export function validateIslandDeliveryTags(
  tags: readonly string[] | undefined,
  context: string,
): string[] {
  if (tags === undefined) return [];
  return checkIslandTags(tags, (reason, tag) =>
    buildError(
      DeliveryErrorCode.TAGS,
      reason === 'empty'
        ? `Invalid island tags for ${context}: at least one tag is required`
        : `${reason === 'duplicate' ? 'Duplicate' : 'Invalid'} island tagName for ${context}: ${tag}`,
    ),
  );
}

/**
 * Resolve the canonical tag list for a capability declaration. `tagNames` is
 * accepted as an artifact-producer alias, but two aliases may not disagree;
 * silently choosing one would make the server and client manifests diverge.
 */
export function resolveIslandDeliveryTags(
  primaryTag: string,
  tags: readonly string[] | undefined,
  tagNames: readonly string[] | undefined,
  context: string = primaryTag,
): string[] {
  if (!isValidTagName(primaryTag)) {
    throw buildError(
      DeliveryErrorCode.TAGS,
      `Invalid island tagName for ${context}: ${primaryTag}`,
    );
  }
  const validatedTags = tags === undefined ? undefined : validateIslandDeliveryTags(tags, context);
  const validatedTagNames =
    tagNames === undefined ? undefined : validateIslandDeliveryTags(tagNames, context);
  if (islandTagsConflict(validatedTags, validatedTagNames)) {
    throw buildError(
      DeliveryErrorCode.TAG_CONFLICT,
      `Conflicting island tags/tagNames for ${context}`,
    );
  }
  return validatedTags ?? validatedTagNames ?? [primaryTag];
}

// Package producers may put aliases on the declaration or its extension.
// Prefer each outer spelling independently, then check that both agree.
export function packageDeliveryTags(
  declaration: OpenElementDeclaration & IslandDeliveryMeta,
): string[] {
  const extension = declaration.openElement as IslandDeliveryMeta | undefined;
  return resolveIslandDeliveryTags(
    declaration.tagName,
    declaration.tags ?? extension?.tags,
    declaration.tagNames ?? extension?.tagNames,
  );
}

export function validateIslandDeliveryExportNames(
  exportNames: Readonly<Record<string, string>> | undefined,
  tags: readonly string[],
  context: string,
): Record<string, string> | undefined {
  if (exportNames === undefined) return undefined;
  if (typeof exportNames !== 'object' || exportNames === null || Array.isArray(exportNames)) {
    throw buildError(
      DeliveryErrorCode.EXPORT_NAMES,
      `Invalid island export names for ${context}: an object is required`,
    );
  }
  const result: Record<string, string> = {};
  checkIslandExports(
    exportNames,
    tags,
    (tag) =>
      buildError(
        DeliveryErrorCode.EXPORT_NAMES,
        `Invalid island export name for ${context}: ${tag}`,
      ),
    result,
  );
  return result;
}

// Island render-directive resolution and delivery-tag expansion (kept with the
// delivery contracts they resolve, not in the scanner that calls them).
/**
 * Single source of truth for island render directives: the
 * `hydrate === 'only' ? false : meta?.ssr` coercion and the
 * `hydrate || upgradeStrategy || 'idle'` fallback are defined here once, and
 * every consumer (plugin.ts, entry-descriptor.ts, island-scanner.ts,
 * build-client.ts) resolves through them.
 */

/** Coerce ssr/dsd for client:only islands: hydrate 'only' forces both off. */
export function resolveIslandSsrDsd(meta: {
  ssr?: boolean;
  dsd?: boolean;
  hydrate?: HydrationStrategy | IslandDeliveryStrategy;
  media?: string;
}): { ssr?: boolean; dsd?: boolean } {
  const clientOnly = meta.hydrate === 'only';
  return {
    ssr: clientOnly ? false : meta.ssr,
    dsd: clientOnly ? false : meta.dsd,
  };
}

/** Effective island upgrade strategy: island metadata -> configured upgrade strategy -> 'idle'. */
export function resolveIslandHydrate(
  hydrate: IslandDeliveryStrategy | undefined,
  upgradeStrategy?: HydrationStrategy,
): IslandDeliveryStrategy;
export function resolveIslandHydrate(
  hydrate: HydrationStrategy | IslandDeliveryStrategy | undefined,
  upgradeStrategy?: HydrationStrategy,
): IslandDeliveryStrategy {
  return hydrate || upgradeStrategy || 'idle';
}

/**
 * Expand a one-to-many capability declaration for the server-side admission
 * graph. The compiler/runtime artifact remains the single module authority;
 * this expansion only gives each delivered native tag its own admission and
 * registration identity.
 */
export function expandIslandDeliveryDecl(island: IslandDecl): IslandDecl[] {
  const delivery = island as IslandDecl & {
    tags?: readonly string[];
    tagNames?: readonly string[];
    exportNames?: Readonly<Record<string, string>>;
  };
  const hasDeliveryTags = delivery.tags !== undefined || delivery.tagNames !== undefined;
  const tags = hasDeliveryTags
    ? resolveIslandDeliveryTags(island.tagName, delivery.tags, delivery.tagNames, island.tagName)
    : [island.tagName];
  const exportNames = validateIslandDeliveryExportNames(delivery.exportNames, tags, island.tagName);
  const { tags: _tags, tagNames: _tagNames, exportNames: _exportNames, ...base } = delivery;
  return tags.map((tagName) => ({
    ...base,
    tagName,
    ...(exportNames?.[tagName] === undefined ? {} : { exportName: exportNames[tagName] }),
  })) as IslandDecl[];
}

/** Package island declaration with delivery aliases resolved. */
export type DeliveryIslandDecl = IslandDecl & IslandDeliveryMeta;
