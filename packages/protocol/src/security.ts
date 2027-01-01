import { OpenElementError } from './errors.ts';

/** HTML5 void elements (never serialized with a closing tag). */
export const VOID_TAGS: ReadonlySet<string> = /*#__PURE__*/ new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** Attributes whose values navigate or load a resource. */
export const URL_SINK_ATTRIBUTES: ReadonlySet<string> = /*#__PURE__*/ new Set([
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'cite',
  'data',
]);

/** Meta http-equiv values that are never emitted from dynamic input. */
export const BLOCKED_HTTP_EQUIV: ReadonlySet<string> = /*#__PURE__*/ new Set([
  'refresh',
  'set-cookie',
  'content-security-policy',
]);

/** Marks stylesheet links owned by the runtime/SSR serializer. */
export const STYLE_LINK_MARKER_ATTR: string = 'data-oe-static-styles';

/** True when an attribute name is an event handler (`on*`, case-insensitive). */
export function isEventHandlerAttrName(name: string): boolean {
  return name.length > 2 && (name.charCodeAt(0) | 32) === 111 && (name.charCodeAt(1) | 32) === 110;
}

const FORBIDDEN_ATTRIBUTE_NAMES: ReadonlySet<string> = new Set([
  'srcdoc',
  'innerhtml',
  'outerhtml',
]);

/** Rejects names that could break out of raw SSR attribute serialization. */
export function isSafeAttributeName(name: string): boolean {
  if (
    name.length === 0 ||
    isEventHandlerAttrName(name) ||
    FORBIDDEN_ATTRIBUTE_NAMES.has(name.toLowerCase())
  ) {
    return false;
  }
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
    const ch = name[i];
    if (ch === '"' || ch === "'" || ch === '=' || ch === '<' || ch === '>' || ch === '/') {
      return false;
    }
  }
  return true;
}

/**
 * Linear URL scheme screen: removes ASCII controls/whitespace, decodes
 * percent escapes in the inspected prefix, then rejects script-bearing
 * schemes case-insensitively.
 */
export function isUnsafeUrlValue(value: string): boolean {
  let out = '';
  for (let i = 0; i < value.length && out.length < 11; i++) {
    let code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) continue;
    if (code === 37 && i + 2 < value.length) {
      const decoded = parseInt(value.slice(i + 1, i + 3), 16);
      if (decoded >= 0) {
        if (decoded <= 0x20 || decoded === 0x7f) {
          i += 2;
          continue;
        }
        code = decoded;
        i += 2;
      }
    }
    out += String.fromCharCode(code);
  }
  return /^(javascript|vbscript|data):/i.test(out);
}

/** Dangerous keys refused on plain-object prop graphs. */
export function isForbiddenPropKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const ATTR_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
};

function escapeWith(value: string, table: Record<string, string>): string {
  if (value == null) return '';
  const input = typeof value === 'string' ? value : String(value);
  let out = '';
  let last = 0;
  for (let i = 0; i < input.length; i++) {
    const replacement = table[input[i]!];
    if (replacement !== undefined) {
      out += input.slice(last, i) + replacement;
      last = i + 1;
    }
  }
  return last === 0 ? input : out + input.slice(last);
}

/** Escape text for HTML text/attribute sinks (all five markup characters). */
export function escapeHtml(value: string): string {
  return escapeWith(value, HTML_ESCAPES);
}

/** Escape a value for a double-quoted HTML attribute. */
export function escapeAttr(value: string): string {
  return escapeWith(value, ATTR_ESCAPES);
}

/** Alias with identical escaping rules for double-quoted attribute values. */
export function escapeAttrValue(value: string): string {
  return escapeWith(value, ATTR_ESCAPES);
}

/** Serialize one marked stylesheet link, refusing unsafe URLs. */
export function formatMarkedStyleLinkTag(href: string): string {
  if (isUnsafeUrlValue(href)) {
    throw new OpenElementError('OE_UNSAFE_URL_SINK', 'Unsafe stylesheet URL');
  }
  return `<link rel="stylesheet" href="${escapeAttr(href)}" ${STYLE_LINK_MARKER_ATTR}>`;
}
