/** HTML constructors called by the server function component compiler. */

import { escapeText } from './internal/compiled/escape-text.ts';
import {
  attributeValueOf,
  classValueOf,
  displayValue,
  serializeHostAttribute,
  styleValueOf,
} from './internal/compiled/runtime/values.ts';
import {
  isSafeAttributeName,
  type TrustedHtml,
  trustedHtml,
  trustedHtmlValue,
} from './internal/core/security.ts';
import { ssrPropertyOnlyNames } from './internal/compiled/server/host-attributes.ts';
import { renderToString } from './internal/compiled/server/render-pipeline.ts';
import { AuthoringErrorCode, frameworkError } from './internal/core/errors.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import { unsafeStreamFrameAttribute } from '@openelement/protocol/stream-frame-policy';
import { VOID_TAGS } from '@openelement/protocol/void-tags';

/** Generated calls pass route and source metadata structurally to nested hosts. */
interface SsrSourceInfo {
  route?: string;
  source?: string;
}

/** Compiler-produced children in authored order. */
interface SsrComposition {
  /**
   * Each group carries the child's raw `slot` value and compiler-produced HTML.
   * Light roots coerce the slot name with the same rule as host attributes.
   */
  groups: ReadonlyArray<readonly [unknown, string]>;
}

// Keep runtime guards for untyped inputs out of the public error catalogues.
const SERVER_TEXT_THENABLE = 'OE_SERVER_TEXT_THENABLE';
const SERVER_CHILDREN_LENGTH_OVERFLOW = 'OE_SERVER_CHILDREN_LENGTH_OVERFLOW';

// Match the page-render guard without a dependency on Router.
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Escape dynamic text with the serializer's display and escaping rules.
 * Reject thenables before coercion when the compiler cannot type the read.
 */
export function __t(value: unknown): string {
  if (typeof value === 'string') return escapeText(value);
  if (isThenable(value)) {
    throw frameworkError(
      SERVER_TEXT_THENABLE,
      '[openElement] __t received a thenable — a Promise is not a normal child; await the value ' +
        'before it reaches a text sink (an annotated Promise prop is refused at the read site)',
      { phase: 'ssr' },
    );
  }
  return escapeText(displayValue(value));
}

/** The element-tag grammar `__h` admits: intrinsic lowercase or a custom-element host. */
const TAG_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * Construct one element's HTML. `attrs` values are the wire truth:
 * `true` emits a bare attribute, `false`/`null`/`undefined` omit it, arrays
 * and records coerce for `class`/`style` exactly like the serializer, and
 * every other value goes through the ONE host-attribute markup writer
 * (`serializeHostAttribute`: shared escape table + URL-scheme screen). The
 * reserved `innerHTML` key is the trusted-HTML sink: its value must carry the
 * trustedHtml brand and becomes the element's content (children must be
 * empty — the compiler's shared walk already enforces that shape).
 * Children already contain HTML from escaped text and compiled component calls.
 */
export function __h(
  tag: string,
  attrs?: Record<string, unknown>,
  children?: readonly unknown[],
): string {
  if (
    typeof tag !== 'string' ||
    !TAG_PATTERN.test(tag) ||
    forbiddenSinkReason('tag', tag) !== null
  ) {
    throw frameworkError(
      AuthoringErrorCode.INVALID_TAG_NAME,
      `[openElement] __h tag ${JSON.stringify(String(tag))} is not an admissible element name — ` +
        'use an intrinsic lowercase element or a custom-element host (raw-text elements are ' +
        'outside the grammar).',
      { phase: 'validation' },
    );
  }
  let open = `<${tag}`;
  let sinkContent: string | undefined;
  for (const [name, value] of attrs ? Object.entries(attrs) : []) {
    if (name === 'innerHTML') {
      // The trusted-HTML sink: brand check first, raw content as the element's
      // children. A forged value (plain object or bare string) fails closed.
      if (value !== null && value !== undefined) sinkContent = trustedHtmlValue(value);
      continue;
    }
    if (!isSafeAttributeName(name)) {
      throw frameworkError(
        AuthoringErrorCode.UNSAFE_ATTRIBUTE_NAME,
        `[openElement] __h attribute name ${JSON.stringify(name)} is unsafe — names must be ` +
          'valid HTML attribute names, not event handlers (on*) or forbidden sinks.',
        { phase: 'validation' },
      );
    }
    let serialized: string;
    if (name === 'class') {
      serialized = classValueOf(value);
      if (serialized === '') continue;
    } else if (name === 'style') {
      serialized = styleValueOf(value);
      if (serialized === '') continue;
    } else if (typeof value === 'boolean' && name.toLowerCase().startsWith('aria-')) {
      serialized = value ? 'true' : 'false';
    } else {
      if (value === false || value === null || value === undefined) continue;
      if (value === true) {
        open += ` ${name}`;
        continue;
      }
      serialized = displayValue(value);
    }
    // Frame-policy admission (defense in depth over the compiler's
    // static-attribute admission): the ONE shared stream-frame predicate judges
    // the name and serialized value, so a script-bearing scheme or a spoofed
    // runtime-marker name fails closed instead of reaching markup through a
    // dynamic prop.
    if (unsafeStreamFrameAttribute(name, serialized)) {
      throw frameworkError(
        AuthoringErrorCode.UNSAFE_URL_SINK,
        `[openElement] __h URL attribute ${JSON.stringify(name)} received a script-bearing ` +
          `scheme (${JSON.stringify(serialized.slice(0, 32))}); the value is refused.`,
        { phase: 'validation' },
      );
    }
    // THE host-attribute markup writer: one escape table and the one URL-scheme
    // screen shared with the generated host producers (S1-02). The full
    // frame-policy admission above stays this constructor's own name channel.
    open += serializeHostAttribute(name, serialized);
  }
  if (VOID_TAGS.has(tag)) return `${open}>`;
  let content = sinkContent ?? '';
  if (sinkContent === undefined && children) {
    // Match Array.map's initial length and hole checks even if coercion mutates children.
    // A proxy can report a fractional length or exceed the array size map would allow.
    const length = Math.trunc(children.length);
    if (length > 0xffff_ffff) {
      throw frameworkError(
        SERVER_CHILDREN_LENGTH_OVERFLOW,
        '[openElement] __h received a child count exceeding the maximum array length.',
        { phase: 'ssr' },
      );
    }
    for (let index = 0; index < length; index++) {
      if (index in children) content += displayValue(children[index]);
    }
  }
  return `${open}>${content}</${tag}>`;
}

let ssrRenderableTags: readonly string[] = [];

/** Inject the renderable nested-host tags for this server process. */
export function __setSsrRenderableTags(tags: readonly string[] | null | undefined): void {
  ssrRenderableTags = tags === null || tags === undefined ? [] : [...tags];
}

/**
 * Render a registered generated host. Light roots substitute children into
 * their slots, while shadow roots receive the children after their template.
 */
export function __ssr(
  tag: string,
  props?: Record<string, unknown>,
  sourceInfo?: SsrSourceInfo,
  composition?: SsrComposition,
): string {
  const registered =
    typeof customElements === 'undefined'
      ? undefined
      : (customElements.get(tag) as (CustomElementConstructor & { __ssr?: unknown }) | undefined);
  const propertyOnlyNames =
    registered === undefined ? undefined : ssrPropertyOnlyNames.get(registered);
  const hostAttrs =
    props === undefined
      ? []
      : Object.keys(props)
          .filter((name) => !propertyOnlyNames?.has(name))
          .map((name) => [name, props[name]] as const);
  const options: {
    props?: Record<string, unknown>;
    sourceInfo?: SsrSourceInfo;
    hostAttrs?: readonly (readonly [string, unknown])[];
    hostChildren?: TrustedHtml;
    projectedChildren?: ReadonlyMap<string, TrustedHtml>;
  } = {
    ...(props === undefined ? {} : { props }),
    ...(sourceInfo === undefined ? {} : { sourceInfo }),
    ...(hostAttrs.length === 0 ? {} : { hostAttrs }),
  };
  if (composition !== undefined && composition.groups.length > 0) {
    // Generated light roots expose a callable producer on their constructor.
    // Paired shadow hosts take light children after their DSD template.
    if (typeof registered?.__ssr === 'function') {
      const projected = new Map<string, string>();
      for (const [rawName, html] of composition.groups) {
        const name = attributeValueOf(rawName) ?? '';
        projected.set(name, (projected.get(name) ?? '') + html);
      }
      options.projectedChildren = new Map(
        [...projected].map(([name, html]) => [name, trustedHtml(html)]),
      );
    } else {
      options.hostChildren = trustedHtml(composition.groups.map(([, html]) => html).join(''));
    }
  }
  return renderToString(
    tag,
    ssrRenderableTags.length === 0 ? options : { ...options, ssrRenderableTags },
  );
}

export { __setRequestTimeStyleSheetUrls } from './internal/compiled/server/style-links.ts';
export { composeFetchMiddleware, createRuntimeAdapter } from './internal/core/runtime.ts';
export type { OpenElementRequestHandler, RuntimeContext } from './internal/core/runtime.ts';
