/**
 * Compose the generated content, declared stylesheet links, and light children
 * into the host markup the browser parser adopts.
 */

import { isSafeAttributeName } from '../../core/security.ts';
import { serializeInlineStyles, serializeStyleLinks } from '../style-link-tags.ts';
import {
  CompiledProgramValidationError,
  RUNTIME_MESSAGES_ENABLED as verbose,
  serializeHostAttribute,
  ServerErrorCode,
} from '../runtime/values.ts';
import {
  serializeShadowTemplate,
  type CompiledDsdOptions,
  type CompiledDsdRootMode,
} from '../dsd.ts';

/**
 * The root the host producer was asked for, in the DSD wire vocabulary.
 *
 * The descriptor's `RootMode` (`light | shadow-open | shadow-closed`) is the
 * caller's vocabulary; `open`/`closed` are the wire spellings
 * `serializeShadowTemplate` validates. The translation happens at the call
 * site, so no second root spelling exists here.
 */
export type GeneratedElementSsrRoot = 'light' | CompiledDsdRootMode;

/**
 * One host artifact request. Every field is typed; there is no raw-markup
 * channel and no unvalidated attribute channel.
 */
export interface GeneratedElementSsrInput {
  /** The registration tag the host derived (never re-derived here). */
  readonly tag: string;
  /** The root the descriptor pinned, in the DSD wire vocabulary. */
  readonly root: GeneratedElementSsrRoot;
  /**
   * Host-tag attributes as `[name, value]` string pairs. The name is screened
   * by the canonical safe-attribute predicate, duplicates (case-insensitive)
   * are refused, and the value is escaped by the shared attribute escaper.
   * Ordered: the emitted attribute order is the caller's order.
   */
  readonly attributes?: readonly (readonly [string, string])[];
  /** The typed DSD platform options the template carries (`dsd.ts`). */
  readonly dsd?: CompiledDsdOptions;
  /** Trusted, already-escaped generated content (the `<Name>__ssr` bytes). */
  readonly content: string;
  /**
   * The external stylesheets the shadow template declares, as site-absolute
   * asset URLs (M09-2e / #1803). The links are written by the ONE canonical
   * marked-link serializer, so the claim's delivery check recognizes them.
   * A shadow root's sheets are declared INSIDE its template (the document head
   * cannot reach a shadow tree); a LIGHT root's document-level delivery is the
   * separate adoption channel, so a non-empty value on a light root is a
   * caller defect.
   */
  readonly styleLinks?: readonly string[];
  /**
   * Standalone `defineElement` built stylesheet texts delivered INSIDE the DSD
   * template as marked `<style data-oe-static-styles>` nodes. A standalone
   * shadow/closed module has no host stylesheet URL resolver, so this is its
   * no-JavaScript delivery channel; a light root carries no template and
   * refuses the channel.
   */
  readonly inlineStyles?: readonly string[];
  /**
   * The host's light children, placed AFTER the template. A shadow root
   * distributes them through its own `<slot>` elements; a light root
   * distributes nothing, so a non-empty value there is a caller defect.
   */
  readonly lightChildren?: string;
}

function hostAttributes(raw: GeneratedElementSsrInput['attributes']): string {
  if (raw === undefined) return '';
  const seen = new Set<string>();
  let markup = '';
  for (const [index, pair] of raw.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new CompiledProgramValidationError(
        `attributes[${index}]`,
        verbose ? 'host attributes must be [name, value] pairs' : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    const name: unknown = pair[0];
    if (typeof name !== 'string' || !isSafeAttributeName(name)) {
      throw new CompiledProgramValidationError(
        'attributes',
        verbose ? `unsafe attribute name ${String(name)}` : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    const value: unknown = pair[1];
    if (typeof value !== 'string') {
      // The one serializer's `class`/`style` value normalization is a server
      // module this leaf must not reach, and guessing a second normalization
      // here would be a second value dialect. Values are normalized by the
      // caller before they cross.
      throw new CompiledProgramValidationError(
        `attributes[${index}]`,
        verbose
          ? `host attribute value for ${JSON.stringify(name)} must be a string`
          : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      throw new CompiledProgramValidationError(
        'attributes',
        verbose ? `duplicate attribute ${JSON.stringify(name)}` : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    seen.add(key);
    // THE host-attribute serializer (runtime/values.ts): one escape table and
    // the ONE URL-scheme screen shared with `__h` and the light-root host writer
    // (S1-02). The pair validation above stays this producer's own ABI dialect.
    markup += serializeHostAttribute(name, value);
  }
  return markup;
}

/**
 * Build the host artifact for one generated element from its content-only
 * `<Name>__ssr` bytes:
 *
 * ```html
 * <tag [attrs]><template shadowrootmode="open|closed" [shadowroot*]>…</template>[lightChildren]</tag>
 * <tag [attrs]>…</tag>                                    (light root)
 * ```
 *
 * The browser parser adopts the template as a real declarative shadow root, so
 * the generated class claims that root instead of calling `attachShadow`.
 */
export function serializeGeneratedElementHtml(input: GeneratedElementSsrInput): string {
  const { tag, root, content } = input;
  if (typeof tag !== 'string' || tag.length === 0) {
    throw new CompiledProgramValidationError(
      'tag',
      verbose ? 'the host tag must be a non-empty string' : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  if (root !== 'light' && root !== 'open' && root !== 'closed') {
    throw new CompiledProgramValidationError(
      'root',
      verbose
        ? `the host root must be "light", "open" or "closed", got ${JSON.stringify(root)}`
        : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  if (typeof content !== 'string') {
    throw new CompiledProgramValidationError(
      'content',
      verbose ? 'generated content must be a string' : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  const lightChildren = input.lightChildren ?? '';
  if (typeof lightChildren !== 'string') {
    throw new CompiledProgramValidationError(
      'lightChildren',
      verbose ? 'light children must be a string' : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  const attributes = hostAttributes(input.attributes);
  const styleLinks = input.styleLinks;
  if (styleLinks !== undefined && !Array.isArray(styleLinks)) {
    throw new CompiledProgramValidationError(
      'styleLinks',
      verbose
        ? 'styleLinks must be an array of stylesheet URLs when present'
        : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  const inlineStyles = input.inlineStyles;
  if (inlineStyles !== undefined && !Array.isArray(inlineStyles)) {
    throw new CompiledProgramValidationError(
      'inlineStyles',
      verbose
        ? 'inlineStyles must be an array of CSS strings when present'
        : ServerErrorCode.PROGRAM_INVALID,
    );
  }
  if (root === 'light') {
    if (lightChildren !== '') {
      throw new CompiledProgramValidationError(
        'lightChildren',
        verbose
          ? 'lightChildren is for shadow-root hosts: a light root consumes its children ' +
              'through projectedChildren'
          : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    if (styleLinks !== undefined && styleLinks.length > 0) {
      throw new CompiledProgramValidationError(
        'styleLinks',
        verbose
          ? 'styleLinks is for shadow-root hosts: a light root delivers its sheets through ' +
              'the document-level adoption channel, not its own subtree'
          : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    if (inlineStyles !== undefined && inlineStyles.length > 0) {
      throw new CompiledProgramValidationError(
        'inlineStyles',
        verbose
          ? 'inlineStyles is for shadow-root hosts: a light root delivers its sheets through ' +
              'the document-level CSS pipeline, not its own subtree'
          : ServerErrorCode.PROGRAM_INVALID,
      );
    }
    // The marker is the light-root OWNERSHIP fact (its region is the host's
    // children), so it is written here exactly as the class lane's serializer
    // writes it: authored attributes first, the marker last. The name is spelled
    // literally because this module is the browser-safe producer LEAF and must
    // not take a package dependency for one constant (the leaf's import set is
    // pinned by `generated-element-dsd-ssr.test.ts`).
    return `<${tag}${attributes} data-oe-light>${content}</${tag}>`;
  }
  // The canonical marked-link writer is shared with the class serializer: one
  // node shape, one URL rule. The template spelling itself stays owned by
  // `serializeShadowTemplate`; the links are a prefix of the same content
  // channel (D-claim-prefix, M09-2e).
  const template = serializeShadowTemplate(
    root,
    `${serializeStyleLinks(styleLinks)}${serializeInlineStyles(inlineStyles)}${content}`,
    input.dsd ?? {},
  );
  return `<${tag}${attributes}>${template}${lightChildren}</${tag}>`;
}
