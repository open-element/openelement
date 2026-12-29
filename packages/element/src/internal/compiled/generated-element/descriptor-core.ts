/**
 * Descriptor normalization shared by the rowless, scalar and full property
 * runtimes. This module is the leaf of the generated-element descriptor graph:
 * it never imports the full declared-property runtime, trusted HTML, JSON seed
 * or SSR props resolver, so production no-property classes can drop them.
 */
import {
  INVALID_TAG_NAME_ERROR_CODE,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { descriptorError } from './descriptor-contract.ts';
import type { GeneratedElementDescriptor, NormalizedDescriptor } from './descriptor-contract.ts';

declare const OE_DOCUMENT_CLIENT_BUILD: boolean | undefined;

export type NormalizedRows = Pick<NormalizedDescriptor, 'properties' | 'byAttribute'>;

export function normalizeDescriptorWithRows(
  descriptor: GeneratedElementDescriptor,
  normalizeRows: (rows: GeneratedElementDescriptor['properties']) => NormalizedRows,
): NormalizedDescriptor {
  assertGeneratedElementTag(descriptor.tag);
  if (typeof descriptor.createRecipe !== 'function') {
    descriptorError(verbose && 'createRecipe must be the generated recipe factory');
  }
  if (descriptor.createInstance !== undefined && typeof descriptor.createInstance !== 'function') {
    descriptorError(verbose && 'createInstance must be a function when present');
  }
  const rootMode = descriptor.root ?? 'light';
  if (rootMode !== 'light' && rootMode !== 'shadow-open' && rootMode !== 'shadow-closed') {
    descriptorError(
      verbose && `root must be light, shadow-open or shadow-closed, got ${String(rootMode)}`,
    );
  }
  if (descriptor.delegatesFocus !== undefined && typeof descriptor.delegatesFocus !== 'boolean') {
    descriptorError(verbose && 'delegatesFocus must be a boolean when present');
  }
  const delegatesFocus = descriptor.delegatesFocus === true;
  if (rootMode === 'light') assertGeneratedLightFocus(delegatesFocus);
  const styles = normalizeGeneratedStyles(descriptor.styles);
  return {
    rootMode,
    delegatesFocus,
    ...normalizeRows(descriptor.properties),
    styles,
    createRecipe: descriptor.createRecipe as NormalizedDescriptor['createRecipe'],
    ...(!(typeof OE_DOCUMENT_CLIENT_BUILD !== 'undefined' && OE_DOCUMENT_CLIENT_BUILD === true) &&
    descriptor.ssrProducer !== undefined
      ? { ssrProducer: descriptor.ssrProducer }
      : {}),
    ...(descriptor.createInstance === undefined
      ? {}
      : { createInstance: descriptor.createInstance as NormalizedDescriptor['createInstance'] }),
  };
}

export function normalizeRowlessDescriptor(
  descriptor: GeneratedElementDescriptor,
): NormalizedDescriptor {
  return normalizeDescriptorWithRows(descriptor, (rows) => {
    if (rows !== undefined && (!Array.isArray(rows) || rows.length !== 0)) {
      descriptorError(verbose && 'declared properties require the generated property runtime');
    }
    return {
      properties: [],
      byAttribute: new Map(),
    };
  });
}

export function assertGeneratedElementTag(tag: string): void {
  if (typeof tag !== 'string' || !tag.includes('-')) {
    descriptorError(
      verbose && 'tag must be a hyphenated custom-element name',
      INVALID_TAG_NAME_ERROR_CODE,
      'validation',
    );
  }
}

export function assertGeneratedLightFocus(delegatesFocus: boolean | undefined): void {
  if (delegatesFocus) descriptorError(verbose && 'delegatesFocus requires a shadow root');
}

export function normalizeGeneratedStyles(
  declaredStyles: readonly StyleSheetLike[] | undefined,
): readonly StyleSheetLike[] {
  // A client-only island's sheets arrive as EMITTED MODULE IMPORTS (2026-11-20).
  // Validate the OBJECT here, before any DOM work: a build that failed to
  // intercept the `.css` import hands over a string (or nothing), and adopting
  // that would render the element silently unstyled. One coded descriptor error
  // is the fail-closed half of that contract; the compiler's
  // CLIENT_STYLES_UNWIRED refusal is the build-time half.
  //
  // Never read `cssRules`: a sheet whose `replace()` is still in flight throws
  // on that read in Firefox (the class lane's KR-2/Q1-B race), and adoption
  // needs no rule read at all.
  if (declaredStyles !== undefined && !Array.isArray(declaredStyles)) {
    descriptorError(verbose && 'styles must be an array of stylesheet objects when present');
  }
  const styles: readonly StyleSheetLike[] = declaredStyles ?? [];
  for (const [index, sheet] of styles.entries()) {
    if (
      typeof sheet !== 'object' ||
      sheet === null ||
      typeof (sheet as { replaceSync?: unknown }).replaceSync !== 'function'
    ) {
      descriptorError(
        verbose &&
          `styles[${index}] is not a stylesheet object: a client-only island's declared sheet must ` +
            'arrive as the module-graph import the build intercepts, never as a string or a missing ' +
            'binding (refusing instead of rendering the element unstyled)',
      );
    }
  }
  return styles;
}
