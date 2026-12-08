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
 * The HTML character references that can change a URL scheme or its ASCII
 * whitespace, decoded with the HTML Standard's character-reference state
 * machine. Entity obfuscation context (verified against the compiler on
 * 2026-09-25): the TSX→Part Program compiler keeps static attribute strings
 * verbatim — `href="javascript&#58;alert(1)"` compiles to the raw entity text
 * `javascript&#58;alert(1)` in the AST, with no HTML-entity decoding — and the
 * browser parser decodes references before its URL check runs. This decoder
 * exists so admission judges the same decoded form the parser does.
 *
 * V1-04: this is the ONE decoder — the Router server-runtime's document
 * bootstrap reads its navigation URLs through it instead of carrying a
 * narrower private copy. The coverage is the standard's, scoped to what a
 * scheme decision can read:
 *
 *   - numeric references: decimal (`&#58` / `&#58;`) and hex (`&#x3a` /
 *     `&#X3A` / `&#x3a;`), digits consumed greedily per branch — a decimal
 *     run never swallows a following `a`-`f` character the way a shared
 *     greedy character class did (the fixed case: `j&#10avascript:` is
 *     `j` + newline + `avascript:`, which trims to `javascript:`); code point
 *     0, a surrogate, and anything above U+10FFFF decode to U+FFFD exactly as
 *     the standard's numeric state says. The standard's C1 Windows-1252
 *     remap is not applied: no remapped code point is a URL delimiter or
 *     trimming whitespace, so it cannot move this decision.
 *   - the named references that decode to a URL delimiter or URL-trimming
 *     whitespace: `&colon;`, `&Tab;`, `&NewLine;`. Named references are
 *     case-sensitive and require the semicolon, per the standard — a
 *     semicolon-less `&colon` is literal text and is NOT decoded.
 *
 * Other named references (the full HTML named table) are deliberately out of
 * scope: none of them decodes to `:` or to ASCII tab/LF, the only characters
 * that can move a scheme-anchored decision.
 */
const URL_SCHEME_CHARACTER_REFERENCE =
  /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|colon;|Tab;|NewLine;)/g;

/** A numeric character reference's code point → the standard's replacement string. */
function numericCharacterReference(
  hexDigits: string | undefined,
  decimalDigits: string | undefined,
): string {
  const code =
    hexDigits !== undefined
      ? Number.parseInt(hexDigits, 16)
      : Number.parseInt(decimalDigits ?? '', 10);
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    return '\uFFFD';
  }
  return String.fromCodePoint(code);
}

/**
 * Decode the URL-scheme-relevant HTML character references in one attribute
 * value (the standard's numeric references plus `&colon;` / `&Tab;` /
 * `&NewLine;`). Shared by the frame-attribute predicate here and the Router
 * server-runtime's document bootstrap; both read a URL the browser will parse
 * from raw attribute text.
 */
export function decodeUrlSchemeCharacterReferences(value: string): string {
  return value.replace(
    URL_SCHEME_CHARACTER_REFERENCE,
    (entity: string, hexDigits: string | undefined, decimalDigits: string | undefined) => {
      if (hexDigits !== undefined || decimalDigits !== undefined) {
        return numericCharacterReference(hexDigits, decimalDigits);
      }
      if (entity === '&colon;') return ':';
      return entity === '&Tab;' ? '\t' : '\n';
    },
  );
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
  const decoded = value.includes('&') ? decodeUrlSchemeCharacterReferences(value) : value;
  if (!decoded.includes(':')) return false;
  return STREAM_FRAME_UNSAFE_URL.test(stripAsciiControls(decoded));
}

/**
 * The URL-value half of the attribute sink policy: whether a URL attribute
 * value carries a script-bearing scheme after entity decoding.
 *
 * This is THE one URL-scheme judgment for every markup sink in the framework.
 * `unsafeStreamFrameAttribute` composes it with the name half (event handlers,
 * runtime-marker spoofing, srcdoc); the host-attribute serializers
 * (`serializeHostAttribute` / `__h` / the generated host producers) consume
 * this half directly because their name channel is already screened by
 * `isSafeAttributeName`, while their framework-reserved pair channel
 * (`data-oe-prop-seed`) must legitimately cross. Without this split the scheme
 * rule would be re-implemented per serializer — the S1-02 defect.
 */
export function unsafeUrlSchemeAttribute(name: string, value: string): boolean {
  return urlAttributes.has(name.toLowerCase()) && hasUnsafeUrlScheme(value);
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
    unsafeUrlSchemeAttribute(lower, value)
  );
}
