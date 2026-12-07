/** Tag and URL rules shared by the generated component compiler and renderers. */

/** Tags the generated compiler refuses in a component template. */
export const STREAM_FRAME_FORBIDDEN_TAGS = [
  'script',
  'style',
  'template',
  'iframe',
  'object',
  'embed',
  'base',
  'meta',
  'link',
] as const;

/**
 * URL-carrying attributes the sink check screens for script-bearing scheme
 * obfuscation; only these attribute names are value-screened.
 */
export const STREAM_FRAME_URL_ATTRIBUTES = [
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
] as const;

/**
 * Control characters at or below this code point are stripped before the
 * URL-scheme test, so tab/newline/control obfuscation cannot smuggle a
 * scheme past admission.
 */
export const STREAM_FRAME_URL_CONTROL_MAX = 32;

/**
 * Schemes refused on URL-carrying attributes.
 */
export const STREAM_FRAME_UNSAFE_URL: RegExp = /^(javascript|vbscript|data):/i;

const urlAttributes: ReadonlySet<string> = new Set(STREAM_FRAME_URL_ATTRIBUTES);

/**
 * Entity obfuscation, verified against the compiler on 2026-09-25: the
 * TSX→Part Program compiler keeps static attribute strings verbatim —
 * `href="javascript&#58;alert(1)"` compiles to the raw entity text
 * `javascript&#58;alert(1)` in the AST, with no HTML-entity decoding.
 * The serializer's escapeAttr re-escapes every `&`, so program data cannot
 * reach the browser as a live entity today: the browser parser sees exactly
 * the AST string and its own URL check runs on that. The decode below is
 * defense in depth, not a currently exploitable gap: it makes admission
 * judge the entity-decoded form, so the deny decision no longer depends on
 * the serializer's escaping invariant.
 *
 * What an HTML parser actually decodes, and therefore what this decode
 * covers: numeric character references with an `x`/`X` hex marker, with or
 * without the trailing semicolon (both `&#58;`/`&#X3A;` and the
 * semicolon-less `&#58`/`&#X3A` decode); the named colon/Tab/NewLine
 * obfuscation set, which requires the semicolon — HTML parsers do not decode
 * non-legacy named references without one. Digit runs are consumed greedily
 * and the outcome stays parser-faithful: the decoded code point equals the
 * parser's, and the scheme-anchored deny regex matches or not exactly as it
 * would on the parser's output. One greedy-hex consequence the corpus pins
 * as a non-match: `&#X3Aalert` decodes to U+03AA ('ʒ') because the trailing
 * 'a' is itself a hex digit — that form never lands a colon.
 */
const STREAM_FRAME_ENTITY = /&(?:#[xX]?[0-9a-fA-F]+;?|colon;|Tab;|NewLine;)/g;

function decodeStreamFrameEntities(value: string): string {
  return value.replace(STREAM_FRAME_ENTITY, (entity) => {
    if (entity.charCodeAt(1) !== 0x23) {
      // named form: &colon; &Tab; &NewLine;
      if (entity === '&colon;') return ':';
      return entity === '&Tab;' ? '\t' : '\n';
    }
    const body = entity.slice(2);
    const hex = body.charCodeAt(0) === 0x78 || body.charCodeAt(0) === 0x58;
    const digits = body.slice(hex ? 1 : 0, body.endsWith(';') ? -1 : undefined);
    const code = hex ? parseInt(digits, 16) : parseInt(digits, 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : entity;
  });
}

function stripAsciiControls(value: string): string {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= STREAM_FRAME_URL_CONTROL_MAX) {
      let out = value.slice(0, index);
      for (let rest = index + 1; rest < value.length; rest += 1) {
        if (value.charCodeAt(rest) > STREAM_FRAME_URL_CONTROL_MAX) out += value[rest]!;
      }
      return out;
    }
  }
  return value;
}

function hasUnsafeUrlScheme(value: string): boolean {
  const decoded = value.includes('&') ? decodeStreamFrameEntities(value) : value;
  if (!decoded.includes(':')) return false;
  return STREAM_FRAME_UNSAFE_URL.test(stripAsciiControls(decoded));
}

/**
 * Whether a static attribute (name/value as authored into the Part Program)
 * makes a streamed frame unsafely installable: event-handler, seed-spoofing,
 * and srcdoc names fail outright, and URL-carrying names fail when the
 * entity-decoded, control-stripped value carries a script scheme.
 */
export function unsafeStreamFrameAttribute(name: string, value: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.startsWith('on') ||
    lower.startsWith('data-oe-') ||
    lower === 'srcdoc' ||
    (urlAttributes.has(lower) && hasUnsafeUrlScheme(value))
  );
}
